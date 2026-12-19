"""全体の指標。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from fd_expression.labels import LABELS
from fd_expression.selection import STEP

MIN_ANALYZED_FRAMES = 25  # 5 秒分（5fps）

CAVEAT = (
    "表情の分類は顔の見た目の動きに基づく参考値で、内面の感情を示すものではありません。"
    "文化差・個人差があります。"
)


@dataclass(frozen=True)
class Summary:
    dominant: str
    distribution: dict[str, float]
    valence: float
    arousal: float
    analyzed_ratio: float
    t0: float
    t1: float


def summarize(probs: np.ndarray, valence: np.ndarray, arousal: np.ndarray, expected: int) -> Summary:
    """格子上の平滑化済みの値から全体の指標を求める。expected は動画全体の格子の数。"""
    valid = np.isfinite(probs).all(axis=1) & np.isfinite(valence) & np.isfinite(arousal)
    count = int(valid.sum())
    if count == 0:
        raise ValueError("no analyzed samples")
    best = probs[valid].argmax(axis=1)
    fractions = np.bincount(best, minlength=len(LABELS)) / count
    distribution = {label: float(fractions[index]) for index, label in enumerate(LABELS)}
    dominant = LABELS[int(fractions.argmax())]
    positions = np.flatnonzero(valid)
    return Summary(
        dominant=dominant,
        distribution=distribution,
        valence=float(valence[valid].mean()),
        arousal=float(arousal[valid].mean()),
        analyzed_ratio=min(1.0, count / max(expected, 1)),
        t0=float(positions[0] * STEP),
        t1=float((positions[-1] + 1) * STEP),
    )
