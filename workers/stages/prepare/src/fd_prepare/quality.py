"""1秒ごとの品質判定（契約 §5）。純粋な計算。"""

from __future__ import annotations

from typing import Any

import numpy as np

MIN_EYE_DISTANCE_PX = 60.0
MIN_BRIGHTNESS = 50.0
MAX_BRIGHTNESS = 220.0
MAX_MOTION = 0.5
MIN_FPS = 20.0
MIN_PRESENT_RATIO = 0.5
REASONS = ("no_face", "face_too_small", "too_dark", "too_bright", "too_much_motion", "low_fps")


def eye_distance_px(landmarks: np.ndarray, width: int, height: int) -> np.ndarray:
    """両目の瞳の中心の間隔（画素）。点が無いフレームは NaN。"""
    right, left = landmarks[:, 468, :2], landmarks[:, 473, :2]
    return np.hypot((right[:, 0] - left[:, 0]) * width, (right[:, 1] - left[:, 1]) * height)


def _motion(t: np.ndarray, box: np.ndarray, width: int, height: int) -> float | None:
    """顔の中心の移動量（顔幅に対する比 / 秒）。連続する検出フレームの間の平均。"""
    if len(t) < 2:
        return None
    center = np.stack([(box[:, 0] + box[:, 2]) / 2 * width, (box[:, 1] + box[:, 3]) / 2 * height], axis=1)
    face_width = (box[:, 2] - box[:, 0]) * width
    step = np.hypot(*np.diff(center, axis=0).T)
    dt = np.diff(t)
    scale = (face_width[1:] + face_width[:-1]) / 2
    valid = (dt > 0) & (scale > 0)
    if not valid.any():
        return None
    return float(np.mean(step[valid] / scale[valid] / dt[valid]))


def segment_count(duration_sec: float, last_t: float) -> int:
    return max(1, int(np.ceil(duration_sec - 1e-9)), int(np.floor(last_t)) + 1)


def build_quality(
    *,
    t: np.ndarray,
    present: np.ndarray,
    box: np.ndarray,
    eye_distance: np.ndarray,
    brightness: np.ndarray,
    fps: float,
    duration_sec: float,
    width: int,
    height: int,
) -> dict[str, Any]:
    """quality.json の中身。brightness は対象者の顔の枠の平均輝度（フレームごと）。"""
    segments = []
    low_fps = fps < MIN_FPS
    for second in range(segment_count(duration_sec, float(t[-1]) if len(t) else 0.0)):
        inside = (t >= second) & (t < second + 1)
        seen = inside & present
        reasons: list[str] = []
        eye = light = motion = None
        if not inside.any() or seen.sum() / inside.sum() < MIN_PRESENT_RATIO:
            reasons.append("no_face")
        else:
            eye = float(np.nanmedian(eye_distance[seen]))
            light = float(np.nanmedian(brightness[seen]))
            motion = _motion(t[seen], box[seen], width, height)
            if eye < MIN_EYE_DISTANCE_PX:
                reasons.append("face_too_small")
            if light < MIN_BRIGHTNESS:
                reasons.append("too_dark")
            if light > MAX_BRIGHTNESS:
                reasons.append("too_bright")
            if motion is not None and motion > MAX_MOTION:
                reasons.append("too_much_motion")
        if low_fps:
            reasons.append("low_fps")
        segments.append(
            {
                "t0": float(second),
                "t1": float(second + 1),
                "usable": not reasons,
                "eyeDistancePx": eye,
                "brightness": light,
                "motion": motion,
                "reasons": reasons,
            }
        )
    return {"version": 1, "segments": segments}


def unusable_ranges(quality: dict[str, Any]) -> list[tuple[str, float, float]]:
    """理由ごとに、その理由が連続する範囲 (理由, t0, t1) にまとめる。"""
    ranges: list[tuple[str, float, float]] = []
    for reason in REASONS:
        start: float | None = None
        end = 0.0
        for segment in quality["segments"]:
            if reason in segment["reasons"]:
                if start is None or segment["t0"] > end:
                    if start is not None:
                        ranges.append((reason, start, end))
                    start = segment["t0"]
                end = segment["t1"]
        if start is not None:
            ranges.append((reason, start, end))
    return ranges


def usable_frame_mask(t: np.ndarray, present: np.ndarray, quality: dict[str, Any]) -> np.ndarray:
    """対象者が映っていて、品質判定が usable な区間にあるフレーム。"""
    mask = present.copy()
    for segment in quality["segments"]:
        if not segment["usable"]:
            mask &= ~((t >= segment["t0"]) & (t < segment["t1"]))
    return mask
