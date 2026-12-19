"""フレームごとの値 → 中央値・標準偏差・信頼度。"""

from __future__ import annotations

from typing import Any

import numpy as np

DEPTH_CONFIDENCE_CAP = 0.4
DEPTH_DISAGREEMENT_MM = 10.0


def summarize(values: np.ndarray) -> tuple[float | None, float | None]:
    """中央値と標準偏差。有限の値が無ければ (None, None)。"""
    finite = values[np.isfinite(values)]
    if finite.size == 0:
        return None, None
    return float(np.median(finite)), float(finite.std())


def stability(value: float, sd: float) -> float:
    """フレーム間のばらつきから決める 0〜1 の値（ばらつきが小さいほど 1）。"""
    return float(np.clip(1.0 - sd / (abs(value) * 0.1 + 0.5), 0.0, 1.0))


def depth_agreement(front_value: float, side_values: np.ndarray) -> float:
    """奥行きの寸法を、横向きのフレームの値と照らした一致の度合い（0.5〜1）。横向きが 3 枚未満なら 1。"""
    finite = side_values[np.isfinite(side_values)]
    if finite.size < 3:
        return 1.0
    gap = abs(float(np.median(finite)) - front_value)
    return float(np.clip(1.0 - gap / DEPTH_DISAGREEMENT_MM, 0.5, 1.0))


def build_measure(
    values: np.ndarray,
    unit: str,
    scale_confidence: float,
    *,
    depth: bool = False,
    side_values: np.ndarray | None = None,
) -> tuple[dict[str, Any], str | None]:
    """`measure`（契約 §10）と、信頼度が 0.5 未満のときの理由。

    信頼度 = 縮尺の信頼度（mm のときだけ）× ばらつきから決める値。奥行きは 0.4 を上限にする。
    """
    value, sd = summarize(values)
    if value is None or sd is None:
        return {"value": None, "unit": unit, "confidence": 0.0, "sd": None}, "測れませんでした"
    steady = stability(value, sd)
    confidence = steady * (scale_confidence if unit == "mm" else 1.0)
    reason = None
    if depth:
        confidence = min(confidence, DEPTH_CONFIDENCE_CAP)
        if side_values is not None:
            confidence *= depth_agreement(value, side_values)
        reason = "奥行き（z）は単眼の映像からの推定のため"
    elif steady < 0.5:
        reason = "フレーム間のばらつきが大きいため"
    elif unit == "mm" and scale_confidence < 0.5:
        reason = "縮尺（虹彩の直径）の信頼度が低いため"
    measure = {
        "value": round(value, 3) + 0.0,
        "unit": unit,
        "confidence": round(confidence, 2),
        "sd": round(sd, 3) + 0.0,
    }
    return measure, reason if measure["confidence"] < 0.5 else None
