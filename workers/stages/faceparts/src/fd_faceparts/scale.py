"""虹彩の直径から縮尺（mm / 画素）を求める。

人の虹彩の横の直径はほぼ一定（11.7mm）とみなす。この仮定による誤差（約 ±5%）が全寸法に乗る。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from fd_common import StageSkip
from fd_common.facemesh import IRIS_DIAMETER_MM, IRIS_LEFT, IRIS_RIGHT

MISMATCH_LIMIT = 0.15
SMALL_IRIS_PX = 12.0
SMALL_IRIS_NOTE = "顔が小さく映っているため、寸法の精度が下がります"


@dataclass(frozen=True)
class ScaleEstimate:
    mm_per_pixel: float
    confidence: float
    iris_px: float
    """使ったフレームの虹彩の直径（左右の平均）の中央値。画素。"""
    kept: np.ndarray
    """入力のフレームごとに、縮尺の計算に使ったか。"""
    notes: list[str]


def iris_diameters(landmarks: np.ndarray, width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
    """フレームごとの、対象者の右目・左目の虹彩の横の直径（画素）。x と y に幅と高さを掛けてから測る。"""
    size = np.array([width, height])

    def horizontal(iris: dict) -> np.ndarray:
        a, b = iris["ring"][0], iris["ring"][2]
        return np.linalg.norm((landmarks[:, a, :2] - landmarks[:, b, :2]) * size, axis=1)

    return horizontal(IRIS_RIGHT), horizontal(IRIS_LEFT)


def confidence_from_variation(variation: float) -> float:
    """変動係数が 2% 以下で 0.9、10% 以上で 0.3、間は線形。"""
    if variation <= 0.02:
        return 0.9
    if variation >= 0.10:
        return 0.3
    return 0.9 - (variation - 0.02) / 0.08 * 0.6


def estimate_scale(landmarks: np.ndarray, width: int, height: int) -> ScaleEstimate:
    """正面のフレームの点 [F, 478, 3]（0〜1）から縮尺を求める。"""
    right, left = iris_diameters(landmarks, width, height)
    mean = (right + left) / 2.0
    mismatch = np.abs(right - left) / np.where(mean > 0, mean, np.nan)
    usable = np.isfinite(mismatch) & (mean > 0)
    kept = usable & (mismatch <= MISMATCH_LIMIT)
    notes: list[str] = []
    capped = False
    if not usable.any():
        raise StageSkip("low_quality", "虹彩の点を測れず、縮尺を決められません")
    if not kept.any():
        # 全フレームで左右の大きさが合わないのは、一時的なずれではなく、左右の虹彩が常に違って見える状態。
        # 値は出すが、縮尺の信頼度を下げて明記する。
        kept = usable
        capped = True
        notes.append(
            "左右の虹彩の大きさが全フレームで合わないため、除かずに全フレームを使いました（縮尺の精度が下がります）"
        )
    diameters = mean[kept]
    iris_px = float(np.median(diameters))
    confidence = confidence_from_variation(float(diameters.std() / diameters.mean()))
    dropped = int((~kept).sum())
    if capped:
        confidence = min(confidence, 0.3)
    elif dropped:
        notes.append(
            f"虹彩の左右の大きさが合わないフレーム {dropped} 枚を、縮尺の計算から除きました（眼鏡などの影響の可能性）"
        )
    if iris_px < SMALL_IRIS_PX:
        confidence = min(confidence, 0.3)
        notes.append(SMALL_IRIS_NOTE)
    return ScaleEstimate(IRIS_DIAMETER_MM / iris_px, confidence, iris_px, kept, notes)
