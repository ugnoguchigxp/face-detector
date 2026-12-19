"""色の計算。sRGB ↔ Lab、ITA°、Monk の段階、目と髪の色の分類、代表色（k-means）。

Lab は CIE L*a*b*（D65、sRGB のガンマを解いてから変換）。`skimage.color` は 0〜1 の sRGB を受け取るので、
uint8 は 255 で割ってから渡す。
"""

from __future__ import annotations

import math

import numpy as np
from skimage.color import lab2rgb, rgb2lab
from sklearn.cluster import KMeans

# Monk Skin Tone Scale by Dr. Ellis Monk, made available by Google LLC (CC BY 4.0).
# 公開されている 10 色の sRGB 値をそのまま使用。 https://skintone.google/get-started
# https://creativecommons.org/licenses/by/4.0/
MONK_HEX: tuple[str, ...] = (
    "#f6ede4",
    "#f3e7db",
    "#f7ead0",
    "#eadaba",
    "#d7bd96",
    "#a07e56",
    "#825c43",
    "#604134",
    "#3a312a",
    "#292420",
)

# 代表色を求めるときに使う画素数の上限（超えたら固定の乱数で間引く）と、必要な最少の画素数。
MAX_SAMPLES = 4000
MIN_PIXELS = 20


def srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """sRGB（整数は 0〜255、浮動小数は 0〜1）から Lab へ。最後の軸が色。"""
    values = np.asarray(rgb)
    scaled = (
        values.astype(np.float64) / 255.0
        if np.issubdtype(values.dtype, np.integer)
        else values.astype(np.float64)
    )
    return rgb2lab(np.clip(scaled, 0.0, 1.0))


def lab_to_srgb(lab: np.ndarray) -> np.ndarray:
    """Lab から sRGB（uint8）へ。範囲外の色は丸める。"""
    return np.round(np.clip(lab2rgb(np.asarray(lab, dtype=np.float64)), 0.0, 1.0) * 255.0).astype(np.uint8)


def hex_to_lab(value: str) -> np.ndarray:
    rgb = np.array([int(value[i : i + 2], 16) for i in (1, 3, 5)], dtype=np.uint8)
    return srgb_to_lab(rgb)


def lab_to_hex(lab: np.ndarray) -> str:
    red, green, blue = lab_to_srgb(np.asarray(lab, dtype=np.float64).reshape(1, 1, 3))[0, 0]
    return f"#{int(red):02X}{int(green):02X}{int(blue):02X}"


def delta_e(first: np.ndarray, second: np.ndarray) -> float:
    """CIE76 の色差（Lab の距離）。"""
    return float(np.linalg.norm(np.asarray(first, dtype=np.float64) - np.asarray(second, dtype=np.float64)))


def chroma_hue(lab: np.ndarray) -> tuple[float, float]:
    """彩度 C*ab と色相角（度、0〜360）。"""
    _, a, b = (float(value) for value in lab)
    return math.hypot(a, b), math.degrees(math.atan2(b, a)) % 360.0


def ita_degrees(lab: np.ndarray) -> float:
    """個体型の角度 ITA° = atan2(L* − 50, b*)（Chardon et al., 1991）。大きいほど明るい肌。"""
    lightness, _, b = (float(value) for value in lab)
    return math.degrees(math.atan2(lightness - 50.0, b))


_MONK_LAB: np.ndarray | None = None


def monk_scale(lab: np.ndarray) -> int:
    """Monk の 10 色のうち、色差が最小の見本の番号（1〜10）。"""
    global _MONK_LAB
    if _MONK_LAB is None:
        _MONK_LAB = np.array([hex_to_lab(value) for value in MONK_HEX])
    distances = np.linalg.norm(_MONK_LAB - np.asarray(lab, dtype=np.float64), axis=1)
    return int(np.argmin(distances)) + 1


def classify_eye(lab: np.ndarray) -> str:
    """虹彩の色の分類。表は L*（明るさ）、彩度 C*、色相角 h（度）で決める。

    1. L* < 28: brown_dark（非常に暗い虹彩は、色相に関わらず濃い茶と見える）
    2. C* < 8: gray
    3. h が 200〜330: blue、100〜200: green、75〜100: hazel
    4. 残り（赤〜橙〜黄に近い 330〜75）: L* < 38 なら brown_dark、それ以外は brown
    """
    lightness = float(lab[0])
    chroma, hue = chroma_hue(lab)
    if lightness < 28.0:
        return "brown_dark"
    if chroma < 8.0:
        return "gray"
    if 200.0 <= hue < 330.0:
        return "blue"
    if 100.0 <= hue < 200.0:
        return "green"
    if 75.0 <= hue < 100.0:
        return "hazel"
    return "brown_dark" if lightness < 38.0 else "brown"


def classify_hair(lab: np.ndarray) -> str:
    """髪の色の分類。

    1. L* < 22: black
    2. C* < 10 かつ L* ≥ 40: gray_white
    3. L* < 35: brown_dark
    4. a* ≥ 17 かつ C* ≥ 28（L* < 60）: red
    5. L* ≥ 58: blond
    6. 残り: brown
    """
    lightness, a, _ = (float(value) for value in lab)
    chroma, _ = chroma_hue(lab)
    if lightness < 22.0:
        return "black"
    if chroma < 10.0 and lightness >= 40.0:
        return "gray_white"
    if lightness < 35.0:
        return "brown_dark"
    if a >= 17.0 and chroma >= 28.0 and lightness < 60.0:
        return "red"
    if lightness >= 58.0:
        return "blond"
    return "brown"


def gray_ratio(lab_pixels: np.ndarray) -> float:
    """明るく（L* ≥ 60）彩度の低い（C* < 12）画素の割合。"""
    chroma = np.hypot(lab_pixels[:, 1], lab_pixels[:, 2])
    return float(np.mean((lab_pixels[:, 0] >= 60.0) & (chroma < 12.0)))


def representative_lab(lab_pixels: np.ndarray, min_pixels: int = MIN_PIXELS) -> np.ndarray | None:
    """画素（[n, 3] の Lab）の代表色。k=2 の k-means の、大きい方の集まりの中心。足りなければ None。"""
    pixels = np.asarray(lab_pixels, dtype=np.float64).reshape(-1, 3)
    if pixels.shape[0] < min_pixels:
        return None
    if pixels.shape[0] > MAX_SAMPLES:
        chosen = np.random.default_rng(0).choice(pixels.shape[0], MAX_SAMPLES, replace=False)
        pixels = pixels[chosen]
    if np.ptp(pixels, axis=0).max() < 0.5:
        return pixels.mean(axis=0)
    model = KMeans(n_clusters=2, n_init=3, random_state=0).fit(pixels)
    return model.cluster_centers_[int(np.argmax(np.bincount(model.labels_, minlength=2)))]
