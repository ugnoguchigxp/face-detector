"""時間軸の扱い: 等間隔への変換、欠測、連続区間、品質の判定、時系列の間引き。"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import numpy as np

FS = 30.0
"""脈波を扱う標準の標本化周波数（Hz）。"""

MAX_GAP_SEC = 0.5
"""これ以下の欠測は線形補間する。超える欠測は、そこで区間を分ける。"""


def uniform_grid(t: np.ndarray, fs: float = FS) -> np.ndarray:
    """先頭から末尾までを fs で割った等間隔の時刻。"""
    if t.size == 0:
        return np.zeros(0)
    count = int(np.floor((float(t[-1]) - float(t[0])) * fs + 1e-9)) + 1
    return float(t[0]) + np.arange(count) / fs


def resample_gapped(
    grid: np.ndarray,
    t: np.ndarray,
    x: np.ndarray,
    *,
    max_gap: float = MAX_GAP_SEC,
    nominal_dt: float | None = None,
) -> np.ndarray:
    """不等間隔で欠測（NaN）のある系列を grid に直す。

    観測の間隔から通常のフレーム間隔を引いた「欠けた長さ」が max_gap 以下なら線形補間し、
    超えるなら、その間の grid の値を NaN のままにする。x は [N] または [N, C]。
    """
    values = np.asarray(x, dtype=np.float64)
    columns = values.reshape(values.shape[0], -1)
    out = np.full((grid.shape[0], columns.shape[1]), np.nan)
    valid = np.isfinite(t) & np.isfinite(columns).all(axis=1)
    if int(valid.sum()) >= 2:
        tv = np.asarray(t, dtype=np.float64)[valid]
        if nominal_dt is None:
            nominal_dt = float(np.median(np.diff(t[np.isfinite(t)]))) if t.size > 1 else 0.0
        for column in range(columns.shape[1]):
            out[:, column] = np.interp(grid, tv, columns[valid, column])
        out[(grid < tv[0]) | (grid > tv[-1])] = np.nan
        for k in np.flatnonzero(np.diff(tv) - nominal_dt > max_gap):
            out[(grid > tv[k]) & (grid < tv[k + 1])] = np.nan
    return out.reshape((grid.shape[0], *values.shape[1:]))


def finite_runs(values: np.ndarray) -> list[tuple[int, int]]:
    """有限な値が連続する区間 [開始, 終了) の一覧。"""
    mask = np.isfinite(values) if values.dtype != bool else values
    if mask.ndim > 1:
        mask = mask.all(axis=tuple(range(1, mask.ndim)))
    padded = np.concatenate(([False], mask, [False]))
    edges = np.flatnonzero(np.diff(padded.astype(np.int8)))
    return [(int(a), int(b)) for a, b in zip(edges[::2], edges[1::2], strict=True)]


def longest_run(mask: np.ndarray) -> tuple[int, int] | None:
    runs = finite_runs(np.asarray(mask, dtype=bool))
    return max(runs, key=lambda run: run[1] - run[0]) if runs else None


def usable_mask(times: np.ndarray, segments: Sequence[dict[str, Any]]) -> np.ndarray:
    """前処理の品質判定で「使える」1 秒区間に入っている時刻か。判定のない時刻は使えない扱い。"""
    mask = np.zeros(times.shape[0], dtype=bool)
    for segment in segments:
        if segment["usable"]:
            mask |= (times >= segment["t0"]) & (times < segment["t1"])
    return mask


def decimate(
    t: np.ndarray, series: dict[str, np.ndarray], *, max_hz: float = 30.0, max_points: int = 20000
) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """時系列の成果物（30Hz 以下・2万点以下）にするために、等間隔に間引く。"""
    if t.size < 2:
        return t, series
    rate = 1.0 / float(np.median(np.diff(t)))
    step = max(int(np.ceil(rate / max_hz - 1e-9)), int(np.ceil(t.size / max_points)), 1)
    return t[::step], {name: values[::step] for name, values in series.items()}
