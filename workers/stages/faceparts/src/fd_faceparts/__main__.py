"""段階 `faceparts` の入口。`python -m fd_faceparts --job-dir <jobDir>`。

正面・無表情のフレームの特徴点を頭に固定した座標系（mm）に直して寸法を測り、`spec.json` と
`modeling-brief.md`、確認用画像、参照画像を出す。この出力が、3D モデリングの入力になる。
"""

from __future__ import annotations

import numpy as np
from fd_common import StageContext, StageSkip, run_stage

from fd_faceparts.align import head_frame, to_head_pixels
from fd_faceparts.brief import build_brief, lookup
from fd_faceparts.colors import colors_from_appearance
from fd_faceparts.frames import MIN_FRONTAL, select_frames
from fd_faceparts.images import MEASURE_LINES
from fd_faceparts.keypoints import extract, median_keypoints
from fd_faceparts.measure import frame_values
from fd_faceparts.outputs import write_images
from fd_faceparts.scale import estimate_scale
from fd_faceparts.shape import margin
from fd_faceparts.spec import base_notes, build_spec, ratios_of, shape_metric_confidence


def main(ctx: StageContext) -> None:
    prep = ctx.prepare()
    selection = select_frames(prep)
    if selection.present_count == 0:
        raise StageSkip("no_face", "対象者の顔が検出されたフレームがありません")
    if selection.frontal.size < MIN_FRONTAL:
        raise StageSkip("low_quality", "正面・無表情のフレームが足りません")

    ctx.progress(0.1, "縮尺を求めています")
    width, height = int(prep.meta["width"]), int(prep.meta["height"])
    scale = estimate_scale(prep.landmarks[selection.frontal], width, height)

    ctx.progress(0.3, "頭に固定した座標系に直しています")
    rows = selection.all
    front, side = np.searchsorted(rows, selection.frontal), np.searchsorted(rows, selection.side)
    points = head_frame(to_head_pixels(prep.landmarks[rows], width, height), front, scale.mm_per_pixel)
    key, aux = extract(points)

    ctx.progress(0.6, "寸法を計算しています")
    values = frame_values(key, aux)
    colors = colors_from_appearance(ctx.dep_result("appearance"))
    spec_args = {
        "values": values,
        "front": front,
        "side": side,
        "keypoints": median_keypoints(key, front),
        "scale": scale,
        "euler": prep.head_euler[selection.frontal],
        "colors": colors,
    }
    spec, reasons = build_spec(**spec_args, notes=[])
    lengths = {name: lookup(spec, name)["value"] for _, _, _, name in MEASURE_LINES}

    ctx.progress(0.8, "画像を作っています")
    attachments = write_images(ctx, prep, selection, lengths)
    spec["notes"] = base_notes(scale, selection, bool(attachments), any(colors.values()))
    ratios = ratios_of(values, front)

    ctx.progress(0.9, "結果を書いています")
    ctx.write_json(
        "json", "faceparts.spec", "spec.json", spec, "顔パーツの計測結果（モデリング用）", schema="faceparts"
    )
    files = [("spec.json", "計測結果（JSON）"), *attachments]
    brief = build_brief(spec, reasons, files, (int(selection.side_left.size), int(selection.side_right.size)))
    ctx.write_text(
        "text",
        "faceparts.brief",
        "modeling-brief.md",
        brief,
        "text/markdown; charset=utf-8",
        "モデリング用の説明書",
    )

    boundary = margin(ratios["widthToHeight"], ratios["jawToCheek"], ratios["foreheadToCheek"]) < 0.05
    ctx.metric(
        "faceparts.face_shape",
        spec["face"]["shape"],
        unit="category",
        confidence=shape_metric_confidence(ratios),
        method="ratio-rules",
        notes=["境界値に近いため、別の分類になる可能性があります"] if boundary else [],
        detail={"ratios": ratios},
    )
    ctx.metric(
        "faceparts.frames_used",
        spec["frames"]["used"],
        unit="count",
        window=(float(prep.t[selection.frontal[0]]), float(prep.t[selection.frontal[-1]])),
        method="frontal-neutral",
        notes=[
            f"横向きのフレーム: 左向き {selection.side_left.size} 枚、右向き {selection.side_right.size} 枚"
        ],
        detail={"yawRangeDeg": spec["frames"]["yawRangeDeg"]},
    )


if __name__ == "__main__":
    run_stage("faceparts", main)
