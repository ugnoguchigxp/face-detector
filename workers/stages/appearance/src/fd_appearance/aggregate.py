"""フレームごとの値を、中央値でまとめる。信頼度は、フレーム間のばらつき（四分位範囲）から決める。"""

from __future__ import annotations

import numpy as np

MAX_CONFIDENCE = 0.9  # 色の校正をしていないため、1 にはしない
FULL_CONFIDENCE_FRAMES = 6


def enough(count: int, total: int) -> bool:
    """値の出たフレームが、選んだフレームの半数以上か。"""
    return count > 0 and count >= (total + 1) // 2


def median_lab(values: list[np.ndarray | None], total: int) -> tuple[np.ndarray | None, float, int]:
    """（中央値の Lab、各成分の四分位範囲のノルム、値の出たフレーム数）。足りなければ中央値は None。"""
    found = np.array([value for value in values if value is not None], dtype=np.float64).reshape(-1, 3)
    if not enough(found.shape[0], total):
        return None, 0.0, found.shape[0]
    spread = np.percentile(found, 75, axis=0) - np.percentile(found, 25, axis=0)
    return np.median(found, axis=0), float(np.linalg.norm(spread)), found.shape[0]


def median_scalar(values: list[float | None], total: int) -> tuple[float | None, float, int]:
    """（中央値、四分位範囲、値の出たフレーム数）。"""
    found = np.array([value for value in values if value is not None], dtype=np.float64)
    if not enough(found.size, total):
        return None, 0.0, int(found.size)
    return (
        float(np.median(found)),
        float(np.percentile(found, 75) - np.percentile(found, 25)),
        int(found.size),
    )


def confidence(spread: float, scale: float, count: int) -> float:
    """ばらつき（scale で 0 になる）と、使えたフレーム数（6 枚で満点）から 0〜MAX_CONFIDENCE。"""
    stability = max(0.0, 1.0 - spread / scale)
    return round(min(MAX_CONFIDENCE, stability) * min(1.0, count / FULL_CONFIDENCE_FRAMES), 3)
