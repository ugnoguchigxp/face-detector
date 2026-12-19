"""分類にかけるフレームの選択（5fps）と、平滑化。"""

from __future__ import annotations

import numpy as np
from fd_common import PrepareData

ANALYSIS_FPS = 5.0
STEP = 1.0 / ANALYSIS_FPS
MAX_ABS_YAW = 30.0
SMOOTH_WINDOW = 5  # 1 秒（5fps）


def select_frames(prep: PrepareData) -> tuple[np.ndarray, np.ndarray]:
    """対象者の顔が検出され、品質が使え、横顔でないフレームを 0.2 秒ごとに 1 枚選ぶ。

    返す値: (格子の番号 [M]、フレーム番号 [M])。格子の番号 k の時刻は k * 0.2 秒。
    """
    with np.errstate(invalid="ignore"):
        facing = np.abs(prep.head_euler[:, 0]) <= MAX_ABS_YAW
    candidate = prep.usable_mask() & facing & np.isfinite(prep.box).all(axis=1)
    frames = np.flatnonzero(candidate)
    bins = np.floor(prep.t[frames] * ANALYSIS_FPS + 1e-6).astype(int)
    bins_unique, first = np.unique(bins, return_index=True)
    return bins_unique, frames[first]


def smooth(values: np.ndarray, window: int = SMOOTH_WINDOW) -> np.ndarray:
    """格子上の値 [K] または [K, C] を、窓 window の移動平均で平滑化する。欠測（NaN）は除いて平均し、
    元が欠測の所は欠測のままにする。"""
    data = values.reshape(values.shape[0], -1).astype(np.float64)
    valid = np.isfinite(data)
    kernel = np.ones(window)
    out = np.full_like(data, np.nan)
    for column in range(data.shape[1]):
        sums = np.convolve(np.where(valid[:, column], data[:, column], 0.0), kernel, mode="same")
        counts = np.convolve(valid[:, column].astype(float), kernel, mode="same")
        mask = valid[:, column] & (counts > 0)
        out[mask, column] = sums[mask] / counts[mask]
    return out.reshape(values.shape)
