"""表情係数と肩の左右を、対象者自身から見た左右にそろえる（契約 §5）。純粋な計算。

動画は鏡像でないものとして扱う。モデルが返す左右が逆だった場合は入れ替える。
表情係数は、視線の向き（瞳の位置）と視線の係数の相関から左右が逆かを判定する。
証拠が足りないときは `DEFAULT_BLENDSHAPES_SWAPPED`（MediaPipe の Left は対象者の左）に従う。
"""

from __future__ import annotations

import numpy as np

DEFAULT_BLENDSHAPES_SWAPPED = False
MIN_GAZE_FRAMES = 30
MIN_GAZE_CORRELATION = 0.3
MIN_SHOULDER_VISIBILITY = 0.5


def mirror_permutation(names: tuple[str, ...]) -> np.ndarray:
    """名前の Left と Right を入れ替えたときの、列の対応（new[:, i] = old[:, permutation[i]]）。"""
    index = {name: i for i, name in enumerate(names)}

    def other(name: str) -> str:
        if name.endswith("Left"):
            return name[:-4] + "Right"
        if name.endswith("Right"):
            return name[:-5] + "Left"
        return name

    return np.array([index[other(name)] for name in names], dtype=np.int64)


def swap_blendshape_sides(blendshapes: np.ndarray, names: tuple[str, ...]) -> np.ndarray:
    return blendshapes[:, mirror_permutation(names)]


def _gaze_x(landmarks: np.ndarray) -> np.ndarray:
    """両目の瞳の、目の幅に対する位置（画像の右向きが正）。"""

    def one(iris: int, a: int, b: int) -> np.ndarray:
        mid = (landmarks[:, a, 0] + landmarks[:, b, 0]) / 2
        return (landmarks[:, iris, 0] - mid) / np.abs(landmarks[:, a, 0] - landmarks[:, b, 0])

    return (one(468, 33, 133) + one(473, 362, 263)) / 2


def gaze_correlation(landmarks: np.ndarray, blendshapes: np.ndarray, names: tuple[str, ...]) -> float | None:
    """「画像の右（= 対象者の左）を見ている」度合いの、瞳の位置と表情係数の相関。

    正なら Left が対象者の左（入れ替え不要）、負なら逆。判定できなければ None。
    """
    column = {name: blendshapes[:, i] for i, name in enumerate(names)}
    toward_subject_left = (
        column["eyeLookOutLeft"]
        + column["eyeLookInRight"]
        - column["eyeLookInLeft"]
        - column["eyeLookOutRight"]
    )
    with np.errstate(invalid="ignore", divide="ignore"):
        gaze = _gaze_x(landmarks)
    valid = np.isfinite(gaze) & np.isfinite(toward_subject_left)
    if valid.sum() < MIN_GAZE_FRAMES:
        return None
    a, b = gaze[valid], toward_subject_left[valid]
    if a.std() < 1e-6 or b.std() < 1e-6:
        return None
    return float(np.corrcoef(a, b)[0, 1])


def blendshapes_swapped(landmarks: np.ndarray, blendshapes: np.ndarray, names: tuple[str, ...]) -> bool:
    correlation = gaze_correlation(landmarks, blendshapes, names)
    if correlation is None or abs(correlation) < MIN_GAZE_CORRELATION:
        return DEFAULT_BLENDSHAPES_SWAPPED
    return correlation < 0


def shoulders_swapped(shoulders: np.ndarray) -> bool:
    """鏡像でない動画では、対象者の左肩は画像の右側にある。逆なら入れ替えが必要。"""
    visible = (shoulders[:, :, 2] >= MIN_SHOULDER_VISIBILITY).all(axis=1)
    if not visible.any():
        return False
    return bool(np.median(shoulders[visible, 0, 0] - shoulders[visible, 1, 0]) < 0)
