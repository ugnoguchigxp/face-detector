"""読唇のための口の領域の切り出し: 96×96、グレースケール、25fps、両目の位置で位置合わせ。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import affine_transform

ROI_SIZE = 96
ROI_FPS = 25.0
# 口の幅が領域の幅に占める割合（Auto-AVSR の学習データの切り出しに近い値）。
MOUTH_WIDTH_FRACTION = 0.58
MOUTH_CORNER_RIGHT = 61
MOUTH_CORNER_LEFT = 291
LIP_TOP = 0
LIP_BOTTOM = 17
IRIS_RIGHT_CENTER = 468
IRIS_LEFT_CENTER = 473
SMOOTH_FRAMES = 5


@dataclass(frozen=True)
class CropParams:
    """切り出しの位置（画素）、傾き（ラジアン。両目を結ぶ線の傾き）、正方形の一辺（画素）。"""

    cx: float
    cy: float
    angle: float
    side: float


def crop_params(landmarks: np.ndarray, width: int, height: int) -> CropParams | None:
    """1 フレームの顔の点（478×3、0〜1）から切り出しの位置を求める。欠けていれば None。"""
    scale = np.array([width, height], dtype=np.float64)
    points = landmarks[:, :2].astype(np.float64) * scale
    needed = [
        MOUTH_CORNER_RIGHT,
        MOUTH_CORNER_LEFT,
        LIP_TOP,
        LIP_BOTTOM,
        IRIS_RIGHT_CENTER,
        IRIS_LEFT_CENTER,
    ]
    if not np.isfinite(points[needed]).all():
        return None
    mouth_width = float(np.linalg.norm(points[MOUTH_CORNER_LEFT] - points[MOUTH_CORNER_RIGHT]))
    if mouth_width <= 0:
        return None
    centre = points[[MOUTH_CORNER_RIGHT, MOUTH_CORNER_LEFT, LIP_TOP, LIP_BOTTOM]].mean(axis=0)
    eyes = points[IRIS_LEFT_CENTER] - points[IRIS_RIGHT_CENTER]
    return CropParams(
        float(centre[0]),
        float(centre[1]),
        float(np.arctan2(eyes[1], eyes[0])),
        mouth_width / MOUTH_WIDTH_FRACTION,
    )


def smooth_params(params: list[CropParams], frames: int = SMOOTH_FRAMES) -> list[CropParams]:
    """切り出しの位置の細かい揺れを移動平均でならす。"""
    if not params:
        return []
    values = np.array([[p.cx, p.cy, p.angle, p.side] for p in params])
    half = frames // 2
    out = []
    for index in range(values.shape[0]):
        window = values[max(0, index - half) : index + half + 1]
        out.append(CropParams(*map(float, window.mean(axis=0))))
    return out


def to_gray(rgb: np.ndarray) -> np.ndarray:
    return (rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114).astype(np.float32)


def warp_mouth(rgb: np.ndarray, params: CropParams, size: int = ROI_SIZE) -> np.ndarray:
    """口の領域を、両目の線が水平になるよう回して size×size のグレースケール（uint8）に切り出す。"""
    gray = to_gray(rgb)
    step = params.side / size
    cos, sin = np.cos(params.angle), np.sin(params.angle)
    matrix = step * np.array([[cos, sin], [-sin, cos]])
    half = np.array([size / 2.0, size / 2.0])
    offset = np.array([params.cy, params.cx]) - matrix @ half
    out = affine_transform(gray, matrix, offset=offset, output_shape=(size, size), order=1, mode="nearest")
    return np.clip(out, 0, 255).astype(np.uint8)


def frame_indices(t: np.ndarray, t0: float, t1: float) -> np.ndarray:
    """区間を 25fps で標本化したときに使う、元の動画のフレーム番号（最も近いフレーム。重複あり）。"""
    count = max(1, int(np.floor((t1 - t0) * ROI_FPS)))
    times = t0 + np.arange(count) / ROI_FPS
    right = np.clip(np.searchsorted(t, times), 0, t.shape[0] - 1)
    left = np.clip(right - 1, 0, t.shape[0] - 1)
    nearer_left = np.abs(times - t[left]) <= np.abs(t[right] - times)
    return np.where(nearer_left, left, right)


MODEL_CROP = 88
MODEL_MEAN = 0.421
MODEL_STD = 0.165


def normalize_frames(frames: np.ndarray) -> np.ndarray:
    """[T, 96, 96]（uint8）→ モデルの入力 [T, 1, 88, 88]。中央を切り出し、0〜1 にして正規化する。"""
    margin = (frames.shape[-1] - MODEL_CROP) // 2
    cropped = frames[:, margin : margin + MODEL_CROP, margin : margin + MODEL_CROP].astype(np.float32) / 255.0
    return ((cropped - MODEL_MEAN) / MODEL_STD)[:, None, :, :].astype(np.float32)
