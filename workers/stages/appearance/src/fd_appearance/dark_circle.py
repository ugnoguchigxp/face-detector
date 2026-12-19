"""くまの指標。目の下の帯と、同じ側の頬の色の差。

ΔL* = 頬の L* − 目の下の L*（正 = 目の下が暗い）。
Δa*・Δb* は目の下から頬を引いた差（目の下が頬よりどちらへ寄っているか）で、Δa* が正なら赤紫寄り、
Δb* が正なら黄〜茶寄り、Δb* が負なら青寄り。
"""

from __future__ import annotations

import numpy as np

from fd_appearance.color import representative_lab

DARK_TRIM = 0.10  # まつ毛や眼鏡の縁を避けるため、L* が下位 10% の画素を除く
NONE_BELOW = 3.0  # ΔL* がこれ未満ならくまなし


def under_eye_lab(lab_pixels: np.ndarray) -> np.ndarray | None:
    """目の下の領域の画素（[n, 3] の Lab）から、L* が下位 10% の画素を除いた代表色。"""
    if lab_pixels.shape[0] == 0:
        return None
    keep = lab_pixels[:, 0] >= np.quantile(lab_pixels[:, 0], DARK_TRIM)
    return representative_lab(lab_pixels[keep])


def differences(under: np.ndarray, cheek: np.ndarray) -> tuple[float, float, float]:
    """（ΔL*, Δa*, Δb*）。"""
    return (
        float(cheek[0] - under[0]),
        float(under[1] - cheek[1]),
        float(under[2] - cheek[2]),
    )


def classify(delta_l: float, delta_b: float) -> str:
    """none（ΔL* < 3）、pigmented（Δb* が正。黄〜茶寄り）、vascular（Δb* が 0 以下。青〜赤紫寄り）。

    Δb* が正で Δa* も正（茶〜赤茶）のときは、色素沈着型（pigmented）として扱う。
    """
    if delta_l < NONE_BELOW:
        return "none"
    if delta_b > 0:
        return "pigmented"
    return "vascular"
