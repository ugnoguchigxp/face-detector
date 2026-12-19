"""白の基準の推定と補正。

白目（強膜）の領域の、明るい側 30% の画素の平均を白とみなし、その色かぶりを打ち消す向きに補正する。
充血や影があるので、補正の強さは 0.5 に抑える。明るさ（輝度）は変えない。
"""

from __future__ import annotations

import numpy as np

STRENGTH = 0.5
BRIGHT_FRACTION = 0.30
MIN_PIXELS = 15
_LUMA = np.array([0.2126, 0.7152, 0.0722])


def srgb_to_linear(rgb: np.ndarray) -> np.ndarray:
    """sRGB（uint8）→ 線形の RGB（0〜1）。"""
    value = np.asarray(rgb, dtype=np.float64) / 255.0
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(linear: np.ndarray) -> np.ndarray:
    """線形の RGB（0〜1）→ sRGB（uint8）。"""
    value = np.clip(linear, 0.0, 1.0)
    encoded = np.where(value <= 0.0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - 0.055)
    return np.round(encoded * 255.0).astype(np.uint8)


def estimate_white(rgb: np.ndarray, sclera: np.ndarray) -> np.ndarray | None:
    """白目の画素（マスク）から、白の色（線形 RGB）を推定する。画素が足りなければ None。"""
    pixels = srgb_to_linear(rgb[sclera])
    if pixels.shape[0] < MIN_PIXELS:
        return None
    luminance = pixels @ _LUMA
    count = max(1, int(np.ceil(pixels.shape[0] * BRIGHT_FRACTION)))
    brightest = np.argsort(luminance)[-count:]
    white = pixels[brightest].mean(axis=0)
    return white if float(white @ _LUMA) > 1e-3 else None


def gains(white: np.ndarray, strength: float = STRENGTH) -> np.ndarray:
    """白が無彩色（同じ輝度）になる倍率を、strength の分だけ適用する倍率。"""
    full = float(white @ _LUMA) / np.maximum(white, 1e-6)
    return 1.0 + strength * (full - 1.0)


def correct(rgb: np.ndarray, white: np.ndarray, strength: float = STRENGTH) -> np.ndarray:
    """画像（uint8）を白の基準で補正する。"""
    return linear_to_srgb(srgb_to_linear(rgb) * gains(white, strength))
