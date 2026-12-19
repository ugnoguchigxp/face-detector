"""段階 `vitals`（健康指標）の入口。`python -m fd_vitals --job-dir <jobDir>`。

心拍・呼吸・瞬目はいずれも参考値。品質が足りないときは値を出さず（null）、理由を notes に書く。
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator

import cv2
import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.prepare import subject_image
from fd_common.video import Frame, iter_frames

from fd_vitals.blink import analyze_blinks, frame_durations
from fd_vitals.heart import HeartEstimate, estimate_heart_rate, estimate_hrv
from fd_vitals.resp import estimate_respiration
from fd_vitals.roi import extract_series, overlay_image
from fd_vitals.timeline import FS, decimate, resample_gapped, uniform_grid, usable_mask

LOW_FPS = 15.0


def _with_progress(ctx: StageContext, frames: Iterable[Frame], total: int) -> Iterator[Frame]:
    for frame in frames:
        if frame.index % 60 == 0:
            ctx.progress(0.05 + 0.6 * frame.index / max(total, 1), "顔の領域の色を取り出し中")
        yield frame


def _capture_index(present: np.ndarray, usable: np.ndarray, euler: np.ndarray) -> int:
    """確認用の画像にするフレーム: 使える区間で、頭の向きが最も正面に近いもの。"""
    candidates = np.flatnonzero(present & usable)
    if candidates.size == 0:
        candidates = np.flatnonzero(present)
    tilt = np.abs(np.nan_to_num(euler[candidates], nan=180.0)).sum(axis=1)
    return int(candidates[int(np.argmin(tilt))])


def _write_overlay(ctx: StageContext, rgb: np.ndarray, landmarks: np.ndarray) -> None:
    target = ctx.stage_dir / "debug" / "roi.jpg"
    target.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(target), cv2.cvtColor(overlay_image(rgb, landmarks), cv2.COLOR_RGB2BGR))
    ctx.artifact(
        "image", "vitals.roi_overlay", "debug/roi.jpg", "image/jpeg", "脈の推定に使った肌の領域（額と両頬）"
    )


def _write_heart_artifacts(ctx: StageContext, grid: np.ndarray, heart: HeartEstimate) -> None:
    pulse = heart.analysis.pulse
    if np.isfinite(pulse).any():
        t, series = decimate(grid, {"pulse": pulse})
        ctx.write_timeseries(
            "vitals.pulse_wave", unit="a.u.", t=t, series=series, description="顔の色の変化から作った脈波"
        )
    windows = heart.analysis.windows
    if windows:
        ctx.write_timeseries(
            "vitals.heart_rate",
            unit="bpm",
            t=[(w.t0 + w.t1) / 2.0 for w in windows],
            series={
                "bpm": [w.bpm if w.used else np.nan for w in windows],
                "snrDb": [w.snr_db if w.snr_db is not None else np.nan for w in windows],
            },
            description="10 秒の窓ごとの心拍（使った窓だけ）と SNR",
        )


def main(ctx: StageContext) -> None:
    prep = ctx.prepare()
    if not prep.present.any():
        raise StageSkip("no_face", "顔が検出されなかったため、健康指標は推定しません。")
    duration = float(prep.meta["durationSec"])
    t = prep.t
    segments = prep.quality["segments"]
    grid = uniform_grid(t, FS)
    usable_grid = usable_mask(grid, segments)

    capture = _capture_index(prep.present, prep.usable_mask(), prep.head_euler)
    frames = _with_progress(ctx, iter_frames(ctx.manifest.video_path), prep.frame_count)
    series = extract_series(frames, prep.landmarks, prep.present, capture=capture)
    if series.snapshot is not None:
        _write_overlay(ctx, subject_image(series.snapshot, prep.box[capture]), prep.landmarks[capture])

    ctx.progress(0.7, "心拍を推定中")
    rgb_grid = np.stack([resample_gapped(grid, t, series.rgb[:, region]) for region in range(3)], axis=1)
    heart = estimate_heart_rate(grid, rgb_grid, usable_grid, duration)
    _write_heart_artifacts(ctx, grid, heart)
    ctx.metric(
        "vitals.heart_rate",
        heart.value,
        unit="bpm",
        confidence=heart.confidence,
        window=heart.window,
        method="pos+welch",
        usable_ratio=heart.usable_ratio,
        notes=heart.notes,
        detail={"snrDb": heart.snr_db, "windowsUsed": heart.windows_used},
    )

    hrv, hrv_notes = estimate_hrv(heart.analysis.pulse, usable_grid, heart)
    ctx.metric(
        "vitals.hrv_rmssd",
        hrv.rmssd_ms if hrv else None,
        unit="ms",
        confidence=heart.confidence if hrv else None,
        window=heart.window if hrv else None,
        method="pos+peaks",
        usable_ratio=heart.usable_ratio,
        notes=[*hrv_notes, "実験的な参考値です。"] if hrv else [*hrv_notes, "実験的な指標です。"],
        detail={"beats": hrv.beats if hrv else 0, "experimental": True},
    )

    ctx.progress(0.85, "呼吸を推定中")
    resp = estimate_respiration(
        duration_sec=duration,
        t=t,
        shoulders=prep.shoulders,
        box=prep.box,
        pulse_grid=grid,
        pulse=heart.analysis.pulse,
        heart_bpm=heart.value,
        pulse_usable=usable_grid,
    )
    if resp.wave is not None and resp.grid is not None:
        wave_t, wave = decimate(resp.grid, {"resp": resp.wave})
        ctx.write_timeseries(
            "vitals.resp_wave", unit="a.u.", t=wave_t, series=wave, description="呼吸の信号（帯域通過後）"
        )
    ctx.metric(
        "vitals.resp_rate",
        resp.value,
        unit="breaths_per_min",
        confidence=resp.confidence,
        method=("+".join(resp.sources) if resp.sources else "shoulders+pulse") + "+welch",
        notes=resp.notes,
        detail={"sources": resp.sources, "snrDb": resp.snr_db},
    )

    ctx.progress(0.95, "瞬目を数え中")
    blink_notes: list[str] = []
    result = analyze_blinks(t, prep.present, prep.bs("eyeBlinkLeft"), prep.bs("eyeBlinkRight"))
    confidence = None
    usable_ratio = None
    if result.count is None:
        blink_notes.append("顔が検出されていた時間が 10 秒未満のため、瞬目は数えません。")
    else:
        durations = frame_durations(t)
        usable_ratio = float(durations[prep.present & usable_mask(t, segments)].sum() / result.face_seconds)
        confidence = min(1.0, result.face_seconds / 60.0) * usable_ratio
        if float(prep.meta["fps"]) < LOW_FPS:
            blink_notes.append("フレームレートが低く、短い瞬きを見落としている可能性があります。")
            confidence /= 2.0
    window = (float(t[prep.present][0]), float(t[prep.present][-1])) if result.count is not None else None
    ctx.metric(
        "vitals.blink_rate",
        result.rate_per_min,
        unit="per_min",
        confidence=confidence,
        window=window,
        method="eyeBlink hysteresis",
        usable_ratio=usable_ratio,
        notes=blink_notes,
        detail={"count": result.count},
    )
    ctx.metric(
        "vitals.perclos",
        result.perclos,
        unit="ratio",
        confidence=confidence,
        window=window,
        method="eyeBlink>0.8",
        usable_ratio=usable_ratio,
        notes=blink_notes,
        detail={},
    )


if __name__ == "__main__":
    run_stage("vitals", main)
