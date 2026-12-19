"""音声の包絡線: 短時間エネルギー（窓 25ms、間隔 10ms）を dB にして 30Hz に直す。"""

from __future__ import annotations

import numpy as np

from fd_lipsync.mouth import activity, to_grid

SAMPLE_RATE = 16000
WINDOW = round(0.025 * SAMPLE_RATE)
HOP = round(0.010 * SAMPLE_RATE)
DYNAMIC_RANGE_DB = 80.0
EPSILON = 1e-10


def energy_db(samples: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """10ms ごとの短時間エネルギー（dB。満点 = 0）と、各窓の中心の時刻（秒）。

    ほぼ無音の窓が深すぎる値で変化量を支配しないよう、最大より 80dB 下を下限にする。
    """
    if samples.shape[0] < WINDOW:
        return np.zeros(0), np.zeros(0)
    count = 1 + (samples.shape[0] - WINDOW) // HOP
    starts = np.arange(count) * HOP
    frames = samples[starts[:, None] + np.arange(WINDOW)[None, :]].astype(np.float64)
    power = (frames**2).mean(axis=1)
    db = 10.0 * np.log10(power + EPSILON)
    db = np.maximum(db, max(db.max() - DYNAMIC_RANGE_DB, -100.0))
    centers = (starts + WINDOW / 2.0) / SAMPLE_RATE
    return db, centers


def envelope_on_grid(samples: np.ndarray, grid: np.ndarray) -> np.ndarray:
    """30Hz の格子上の包絡線（dB）。音声の範囲の外は NaN。"""
    db, centers = energy_db(samples)
    if db.shape[0] < 2:
        return np.full(grid.shape, np.nan)
    return to_grid(centers, db, grid, max_gap=0.05)


def change_magnitude(envelope: np.ndarray) -> np.ndarray:
    """包絡線の変化の大きさ（1 階差分の絶対値を 0.2 秒で平滑化）。"""
    return activity(envelope)
