"""表情係数（MediaPipe の blendshapes）から Action Unit の強さを求める。

名前で引く（並びの番号を仮定しない）。左右があるものは平均。値は 0〜1。
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

# AU → 左右の平均を取る表情係数。
_PAIRS: dict[str, tuple[str, str]] = {
    "AU02": ("browOuterUpLeft", "browOuterUpRight"),
    "AU04": ("browDownLeft", "browDownRight"),
    "AU05": ("eyeWideLeft", "eyeWideRight"),
    "AU06": ("cheekSquintLeft", "cheekSquintRight"),
    "AU07": ("eyeSquintLeft", "eyeSquintRight"),
    "AU09": ("noseSneerLeft", "noseSneerRight"),
    "AU10": ("mouthUpperUpLeft", "mouthUpperUpRight"),
    "AU12": ("mouthSmileLeft", "mouthSmileRight"),
    "AU14": ("mouthDimpleLeft", "mouthDimpleRight"),
    "AU15": ("mouthFrownLeft", "mouthFrownRight"),
    "AU20": ("mouthStretchLeft", "mouthStretchRight"),
    "AU23": ("mouthPressLeft", "mouthPressRight"),
    "AU45": ("eyeBlinkLeft", "eyeBlinkRight"),
}
# AU → 1 つの表情係数。
_SINGLES: dict[str, str] = {
    "AU01": "browInnerUp",
    "AU17": "mouthShrugLower",
    "AU26": "jawOpen",
}
_AU25_PAIR = ("mouthLowerDownLeft", "mouthLowerDownRight")

AU_NAMES: tuple[str, ...] = tuple(sorted([*_PAIRS, *_SINGLES, "AU25"]))


class MissingBlendshapeError(ValueError):
    """前処理の出力に、AU の計算に必要な表情係数が無い。"""


def compute_aus(names: Sequence[str], blendshapes: np.ndarray) -> dict[str, np.ndarray]:
    """AU 名 → フレームごとの強さ（未検出のフレームは NaN）。

    names は `blendshape_names`、blendshapes は [N, 52] の配列。
    """
    index = {name: position for position, name in enumerate(names)}

    def column(name: str, au: str) -> np.ndarray:
        if name not in index:
            raise MissingBlendshapeError(f"{au} の計算に必要な表情係数 {name} が前処理の出力にありません")
        return blendshapes[:, index[name]].astype(np.float64)

    values: dict[str, np.ndarray] = {}
    for au, (left, right) in _PAIRS.items():
        values[au] = (column(left, au) + column(right, au)) / 2.0
    for au, name in _SINGLES.items():
        values[au] = column(name, au)
    lower = (column(_AU25_PAIR[0], "AU25") + column(_AU25_PAIR[1], "AU25")) / 2.0
    values["AU25"] = np.fmax(lower, column("jawOpen", "AU25") * 0.5)
    return {au: np.clip(values[au], 0.0, 1.0) for au in AU_NAMES}


def downsample(
    t: np.ndarray, aus: dict[str, np.ndarray], rate: float = 10.0
) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """AU の時系列を rate Hz の格子に間引く（格子 1 つ分の平均。値が無い格子は NaN）。"""
    count = int(np.floor(t[-1] * rate + 1e-6)) + 1
    bins = np.floor(t * rate + 1e-6).astype(int)
    out: dict[str, np.ndarray] = {}
    for name, series in aus.items():
        valid = np.isfinite(series)
        sums = np.bincount(bins[valid], weights=series[valid], minlength=count)
        counts = np.bincount(bins[valid], minlength=count)
        out[name] = np.where(counts > 0, sums / np.maximum(counts, 1), np.nan)
    return np.arange(count) / rate, out
