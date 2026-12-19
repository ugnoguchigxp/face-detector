"""瞬目の検出と PERCLOS（表情係数 eyeBlinkLeft / eyeBlinkRight から）。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

CLOSE_ABOVE = 0.5
OPEN_BELOW = 0.3
MIN_BLINK_SEC = 0.05
MAX_BLINK_SEC = 0.5
PERCLOS_ABOVE = 0.8
MIN_FACE_SEC = 10.0


@dataclass(frozen=True)
class BlinkResult:
    count: int | None
    rate_per_min: float | None
    perclos: float | None
    face_seconds: float
    events: list[tuple[float, float]]
    """瞬目の (閉じ始め, 開き終わり) の時刻。"""


def frame_durations(t: np.ndarray) -> np.ndarray:
    """各フレームが受け持つ時間（次のフレームまでの間隔。最後は中央値）。"""
    if t.size < 2:
        return np.zeros(t.shape[0])
    gaps = np.diff(t)
    return np.append(gaps, np.median(gaps))


def detect_blinks(t: np.ndarray, closure: np.ndarray) -> list[tuple[float, float]]:
    """閉眼の度合い（0〜1、検出なしは NaN）から瞬目を検出する。

    0.5 を超えたら閉、0.3 を下回ったら開（ヒステリシス）。閉の継続が 0.05〜0.5 秒のものを瞬目とする。
    それより長い閉眼や、閉じている途中で顔が検出されなくなったものは数えない。
    """
    events: list[tuple[float, float]] = []
    start: int | None = None
    for index, value in enumerate(closure):
        if np.isnan(value):
            start = None
        elif start is None:
            if value > CLOSE_ABOVE:
                start = index
        elif value < OPEN_BELOW:
            duration = float(t[index] - t[start])
            if MIN_BLINK_SEC <= duration <= MAX_BLINK_SEC:
                events.append((float(t[start]), float(t[index])))
            start = None
    return events


def analyze_blinks(t: np.ndarray, present: np.ndarray, left: np.ndarray, right: np.ndarray) -> BlinkResult:
    """瞬目の回数、1 分あたりの回数、PERCLOS を求める。顔が検出されていた時間が 10 秒未満なら None。"""
    closure = np.where(present, (left + right) / 2.0, np.nan)
    seen = present & np.isfinite(closure)
    durations = frame_durations(t)
    face_seconds = float(durations[seen].sum())
    if face_seconds < MIN_FACE_SEC:
        return BlinkResult(None, None, None, face_seconds, [])
    events = detect_blinks(t, closure)
    closed_seconds = float(durations[seen & (closure > PERCLOS_ABOVE)].sum())
    return BlinkResult(
        count=len(events),
        rate_per_min=len(events) / (face_seconds / 60.0),
        perclos=closed_seconds / face_seconds,
        face_seconds=face_seconds,
        events=events,
    )
