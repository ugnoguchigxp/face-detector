"""解析に使うフレームの選択。"""

from __future__ import annotations

import numpy as np
from fd_common import PrepareData

MAX_FRAMES = 12
MIN_FRAMES = 3
MAX_ANGLE_DEG = 10.0  # 正面に近い（|yaw|、|pitch| がこれ未満）
MAX_BLINK = 0.2  # 目が開いている（瞬目の係数がこれ未満）


def candidate_frames(prep: PrepareData) -> np.ndarray:
    """品質が使える区間で、正面に近く、目が開いているフレームの番号。"""
    yaw, pitch = prep.head_euler[:, 0], prep.head_euler[:, 1]
    blink_left, blink_right = prep.bs("eyeBlinkLeft"), prep.bs("eyeBlinkRight")
    with np.errstate(invalid="ignore"):
        frontal = (np.abs(yaw) < MAX_ANGLE_DEG) & (np.abs(pitch) < MAX_ANGLE_DEG)
        open_eyes = (blink_left < MAX_BLINK) & (blink_right < MAX_BLINK)
    finite = np.isfinite(prep.landmarks[:, :, :2]).all(axis=(1, 2))
    return np.flatnonzero(prep.usable_mask() & frontal & open_eyes & finite)


def select_frames(prep: PrepareData, limit: int = MAX_FRAMES) -> list[int]:
    """候補から、時刻が均等になるように最大 limit 枚を選ぶ（フレーム番号の昇順）。"""
    candidates = candidate_frames(prep)
    if candidates.size <= limit:
        return [int(index) for index in candidates]
    times = prep.t[candidates]
    chosen: list[int] = []
    for target in np.linspace(times[0], times[-1], limit):
        for position in np.argsort(np.abs(times - target)):
            index = int(candidates[position])
            if index not in chosen:
                chosen.append(index)
                break
    return sorted(chosen)
