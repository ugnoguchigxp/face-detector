"""平滑化した確率の時系列 → 表情の区間。"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from fd_expression.labels import LABELS
from fd_expression.selection import STEP

MIN_PROBABILITY = 0.5
MIN_DURATION = 1.0
SPEAKING_STD = 0.1
SPEAKING_CONFIDENCE_FACTOR = 0.7
TOP_AU_COUNT = 3


@dataclass(frozen=True)
class Episode:
    label: str
    first: int  # 格子の番号（含む）
    last: int  # 格子の番号（含む）
    mean_probability: float

    @property
    def t0(self) -> float:
        return self.first * STEP

    @property
    def t1(self) -> float:
        return (self.last + 1) * STEP


def find_episodes(
    probs: np.ndarray, *, min_probability: float = MIN_PROBABILITY, min_duration: float = MIN_DURATION
) -> list[Episode]:
    """probs は格子上の確率 [K, 8]（LABELS の順、欠測は NaN）。

    最大の分類が min_probability 以上で min_duration 以上続く範囲を 1 区間にする。neutral は出さない。
    """
    min_samples = math.ceil(min_duration / STEP - 1e-9)
    valid = np.isfinite(probs).all(axis=1)
    filled = np.where(valid[:, None], probs, -1.0)
    best = filled.argmax(axis=1)
    top = filled.max(axis=1)
    keep = valid & (top >= min_probability)
    episodes: list[Episode] = []
    start = 0
    count = probs.shape[0]
    while start < count:
        if not keep[start]:
            start += 1
            continue
        end = start
        while end + 1 < count and keep[end + 1] and best[end + 1] == best[start]:
            end += 1
        label = LABELS[best[start]]
        if end - start + 1 >= min_samples and label != "neutral":
            mean = float(probs[start : end + 1, best[start]].mean())
            episodes.append(Episode(label, start, end, mean))
        start = end + 1
    return episodes


def au_means(t: np.ndarray, aus: dict[str, np.ndarray], t0: float, t1: float) -> dict[str, float]:
    """区間 [t0, t1) の AU の平均（値のある AU だけ）。"""
    inside = (t >= t0) & (t < t1)
    means: dict[str, float] = {}
    for name, series in aus.items():
        values = series[inside]
        values = values[np.isfinite(values)]
        if values.size:
            means[name] = float(values.mean())
    return means


def top_aus(means: dict[str, float], count: int = TOP_AU_COUNT) -> list[dict[str, float | str]]:
    ranked = sorted(means.items(), key=lambda item: (-item[1], item[0]))[:count]
    return [{"au": name, "mean": round(value, 4)} for name, value in ranked]


def is_speaking(t: np.ndarray, aus: dict[str, np.ndarray], t0: float, t1: float) -> bool:
    """区間内の AU25・AU26（口の開き）の時間方向の標準偏差が大きければ、話している。"""
    inside = (t >= t0) & (t < t1)
    for name in ("AU25", "AU26"):
        values = aus[name][inside]
        values = values[np.isfinite(values)]
        if values.size >= 2 and float(values.std()) > SPEAKING_STD:
            return True
    return False
