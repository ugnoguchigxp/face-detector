"""口の動きの信号（契約 §5 の facetrack から）。

口の開き = `jawOpen` と、上下の唇の内側の点（13 と 14）の距離を両目の間隔で割ったもの、の平均。
未検出のフレームは欠測（NaN）。30Hz の等間隔に直し、
動きの大きさ（1 階差分の絶対値を 0.2 秒で平滑化）も求める。
"""

from __future__ import annotations

import numpy as np

GRID_HZ = 30.0
SMOOTH_SECONDS = 0.2
UPPER_INNER_LIP = 13
LOWER_INNER_LIP = 14
# 両目の間隔は虹彩の中心（MediaPipe の 468 と 473）。
IRIS_RIGHT_CENTER = 468
IRIS_LEFT_CENTER = 473


def grid_times(duration: float) -> np.ndarray:
    """30Hz の等間隔の時刻（先頭は 0）。"""
    return np.arange(int(np.floor(duration * GRID_HZ)) + 1) / GRID_HZ


def raw_mouth_opening(present: np.ndarray, landmarks: np.ndarray, jaw_open: np.ndarray) -> np.ndarray:
    """フレームごとの口の開き。顔が無い・値が欠けているフレームは NaN。"""
    upper = landmarks[:, UPPER_INNER_LIP, :2].astype(np.float64)
    lower = landmarks[:, LOWER_INNER_LIP, :2].astype(np.float64)
    eyes = landmarks[:, IRIS_LEFT_CENTER, :2].astype(np.float64) - landmarks[:, IRIS_RIGHT_CENTER, :2]
    eye_distance = np.linalg.norm(eyes, axis=1)
    lip_distance = np.linalg.norm(upper - lower, axis=1)
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = np.where(eye_distance > 0, lip_distance / eye_distance, np.nan)
    opening = (jaw_open.astype(np.float64) + ratio) / 2.0
    opening[~present] = np.nan
    return opening


def to_grid(t: np.ndarray, values: np.ndarray, grid: np.ndarray, max_gap: float = 0.1) -> np.ndarray:
    """不等間隔の系列を等間隔に直す（線形補間）。

    欠測をまたぐ補間はしない: 格子点を挟む 2 つの有効な点の間隔が max_gap 秒より長ければ NaN。
    有効な点の範囲の外も NaN。
    """
    valid = np.isfinite(values)
    out = np.full(grid.shape, np.nan)
    if valid.sum() < 2:
        return out
    tv, vv = t[valid], values[valid]
    right = np.clip(np.searchsorted(tv, grid, side="left"), 1, tv.shape[0] - 1)
    left = right - 1
    inside = (grid >= tv[0]) & (grid <= tv[-1])
    short = (tv[right] - tv[left]) <= max_gap
    keep = inside & short
    out[keep] = np.interp(grid[keep], tv, vv)
    return out


def smooth(values: np.ndarray, seconds: float = SMOOTH_SECONDS, hz: float = GRID_HZ) -> np.ndarray:
    """移動平均。欠測は無視して平均する（中心が欠測なら欠測のまま）。"""
    width = max(1, round(seconds * hz))
    valid = np.isfinite(values)
    kernel = np.ones(width)
    total = np.convolve(np.where(valid, values, 0.0), kernel, mode="same")
    count = np.convolve(valid.astype(float), kernel, mode="same")
    with np.errstate(invalid="ignore", divide="ignore"):
        out = np.where(count > 0, total / count, np.nan)
    out[~valid] = np.nan
    return out


def activity(signal: np.ndarray) -> np.ndarray:
    """動きの大きさ: 1 階差分の絶対値を 0.2 秒で平滑化。欠測に接する差分は欠測。"""
    diff = np.full(signal.shape, np.nan)
    diff[1:] = np.abs(np.diff(signal))
    return smooth(diff)
