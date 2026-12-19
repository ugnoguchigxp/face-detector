"""前処理の本体。各部分をつなぐ。判断や計算は各モジュールに置く。"""

from __future__ import annotations

import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np
from fd_common import StageContext, StageSkip
from fd_common.heavy import heavy_lock
from fd_common.prepare import subject_image
from fd_common.video import iter_frames, read_meta

from fd_prepare.assemble import assemble
from fd_prepare.audio import extract_audio, probe_lead, speech_frames
from fd_prepare.keyframes import crop_keyframe, select_keyframes
from fd_prepare.overlay import compose_grid, overlay_indices, render_tile
from fd_prepare.quality import build_quality, eye_distance_px, unusable_ranges, usable_frame_mask
from fd_prepare.scan import scan_video
from fd_prepare.subject import select_subject
from fd_prepare.types import Detectors, Scan
from fd_prepare.writer import build_meta, write_facetrack, write_jpeg, write_validated_json

OpenDetectors = Callable[[Path], Detectors]


def _write_meta_only(ctx: StageContext, video: dict, scan: Scan) -> None:
    """対象者が決まらないときも、動画の情報は残す。"""
    meta = build_meta(video, subject_present_ratio=0.0, face_count_max=scan.face_count_max)
    write_validated_json(ctx.stage_dir / "meta.json", "prepare-meta", meta)


def _render_images(
    ctx: StageContext,
    video_path: Path,
    scan: Scan,
    arrays: dict[str, np.ndarray],
    assignment: np.ndarray,
    keyframe_indices: list[int],
) -> list[dict]:
    """代表フレームと確認用の画像を、1回の復号で書く。keyframes.json の中身を返す。"""
    tile_indices = overlay_indices(len(scan.frames))
    wanted = set(keyframe_indices) | set(tile_indices)
    entries: dict[int, dict] = {}
    tiles: dict[int, np.ndarray] = {}
    if wanted:
        for frame in iter_frames(video_path, stop=max(wanted) + 1):
            if frame.index not in wanted:
                continue
            others = [b for i, b in enumerate(scan.frames[frame.index].boxes) if i != assignment[frame.index]]
            present = bool(arrays["present"][frame.index])
            image = subject_image(frame.rgb, arrays["box"][frame.index])
            if frame.index in keyframe_indices:
                crop, region = crop_keyframe(image, arrays["box"][frame.index], others)
                name = f"kf_{keyframe_indices.index(frame.index):02d}.jpg"
                write_jpeg(ctx.stage_dir / "keyframes" / name, crop)
                entries[frame.index] = {"file": name, "t": float(frame.t), "box": [float(v) for v in region]}
            if frame.index in tile_indices:
                tiles[frame.index] = render_tile(
                    image,
                    frame.t,
                    arrays["box"][frame.index] if present else None,
                    arrays["landmarks"][frame.index] if present else None,
                    others,
                )
    if tiles:
        write_jpeg(
            ctx.stage_dir / "debug" / "track_overlay.jpg", compose_grid([tiles[i] for i in sorted(tiles)])
        )
    return [entries[i] for i in keyframe_indices]


def run(ctx: StageContext, open_detectors: OpenDetectors) -> None:
    audio = ctx.stage_dir / "audio.wav"
    audio.unlink(missing_ok=True)
    video_path = ctx.manifest.video_path
    video = read_meta(video_path)
    if video["frameCount"] == 0:
        raise ValueError("the video has no frames")
    ctx.stage_dir.mkdir(parents=True, exist_ok=True)

    hint = ctx.manifest.subject_hint
    with heavy_lock():
        detectors = open_detectors(ctx.models_dir)
        try:
            scan = scan_video(
                iter_frames(video_path),
                detectors.face,
                detectors.pose,
                total_frames=video["frameCount"],
                check_ambiguous=hint is None,
                progress=lambda fraction: ctx.progress(0.05 + 0.8 * fraction, "顔を追跡中"),
            )
        finally:
            detectors.close()
    for model in detectors.models:
        ctx.model(model["name"], model["version"], license=model["license"], source=model["source"])
    if len(scan.frames) != video["frameCount"] and not scan.aborted:
        raise RuntimeError("the number of scanned frames differs from the frame count")

    try:
        if scan.aborted:
            raise StageSkip("subject_ambiguous", "対象者を画面上で指定してください")
        assignment = select_subject([f.boxes for f in scan.frames], scan.t, hint)
    except StageSkip:
        _write_meta_only(ctx, video, scan)
        raise

    ctx.progress(0.88, "頭の向きと品質を計算中")
    arrays = assemble(scan, assignment)
    present = arrays["present"]
    quality = build_quality(
        t=arrays["t"],
        present=present,
        box=arrays["box"],
        eye_distance=eye_distance_px(arrays["landmarks"], video["width"], video["height"]),
        brightness=arrays["brightness"],
        fps=video["fps"],
        duration_sec=video["durationSec"],
        width=video["width"],
        height=video["height"],
    )
    keyframe_indices = select_keyframes(
        arrays["t"], arrays["head_euler"], usable_frame_mask(arrays["t"], present, quality)
    )

    ctx.progress(0.92, "画像を書き出し中")
    keyframes = _render_images(ctx, video_path, scan, arrays, assignment, keyframe_indices)
    write_validated_json(ctx.stage_dir / "keyframes" / "keyframes.json", "keyframes", keyframes)
    write_facetrack(ctx.stage_dir / "facetrack.npz", arrays)
    meta = build_meta(video, subject_present_ratio=float(present.mean()), face_count_max=scan.face_count_max)
    write_validated_json(ctx.stage_dir / "meta.json", "prepare-meta", meta)

    for reason, t0, t1 in unusable_ranges(quality):
        ctx.segment("prepare.unusable", t0, t1, reason)
    ctx.write_json("json", "prepare.quality", "quality.json", quality, "1秒ごとの品質判定", schema="quality")
    if (ctx.stage_dir / "debug" / "track_overlay.jpg").is_file():
        ctx.artifact(
            "image",
            "prepare.track_overlay",
            "debug/track_overlay.jpg",
            "image/jpeg",
            "追跡結果を重ねた確認用の画像",
        )
    print(f"subjectPresentRatio={meta['subjectPresentRatio']:.3f}", file=sys.stderr)

    # 他の出力が完了してから最後に音声を保存する。
    if video["hasAudio"] and ctx.has_scope("speech") and scan.face_count_max == 1:
        ctx.progress(0.97, "対象者の口が動く区間の音声を分離中")
        allowed = speech_frames(arrays)
        if allowed.any():
            extract_audio(
                video_path,
                audio,
                duration_sec=video["durationSec"],
                lead_sec=probe_lead(video_path).lead_sec,
                allowed_frames=(arrays["t"], allowed),
            )
