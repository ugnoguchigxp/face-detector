"""顔の点から肌の領域（額・左頬・右頬）を作り、フレームごとの平均 RGB を求める。"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

import cv2
import numpy as np
from fd_common.video import Frame

ROI_NAMES = ("forehead", "cheek_left", "cheek_right")
MIN_PIXELS = 200
"""領域の画素数がこれ未満のフレームは欠測にする。"""

# MediaPipe Face Landmarker の点の番号。
# 額: 眉の上端の点の列と、額の上端の点の列を結び、眉側から 15〜70% の帯を使う（眉と髪の生え際を避ける）。
_BROW_TOP = (66, 107, 9, 336, 296)
_FOREHEAD_TOP = (67, 109, 10, 338, 297)
_FOREHEAD_BAND = (0.15, 0.70)
# 頬: 目の下から口の横、鼻の脇から顔の輪郭の手前まで。「…_left」は対象者の左（画面の右側）。
_CHEEK = {
    "cheek_left": (347, 348, 329, 355, 429, 279, 358, 423, 425, 280),
    "cheek_right": (118, 119, 100, 126, 209, 49, 129, 203, 205, 50),
}


def roi_polygons(landmarks: np.ndarray, width: int, height: int) -> dict[str, np.ndarray]:
    """1 フレームの顔の点（[478, 3]、0〜1）から、画素座標の多角形 [K, 2] を作る。"""
    xy = np.asarray(landmarks[:, :2], dtype=np.float64) * [width, height]
    brow, top = xy[list(_BROW_TOP)], xy[list(_FOREHEAD_TOP)]
    lower = brow + _FOREHEAD_BAND[0] * (top - brow)
    upper = brow + _FOREHEAD_BAND[1] * (top - brow)
    polygons = {"forehead": np.concatenate([lower, upper[::-1]])}
    for name, indices in _CHEEK.items():
        polygons[name] = xy[list(indices)]
    return polygons


def mean_rgb(rgb: np.ndarray, polygon: np.ndarray) -> tuple[np.ndarray, int]:
    """多角形の内側の平均 RGB（float64）と画素数。画像の外にはみ出した部分は数えない。"""
    height, width = rgb.shape[:2]
    if not np.all(np.isfinite(polygon)):
        return np.full(3, np.nan), 0
    x0 = max(int(np.floor(polygon[:, 0].min())), 0)
    x1 = min(int(np.ceil(polygon[:, 0].max())) + 1, width)
    y0 = max(int(np.floor(polygon[:, 1].min())), 0)
    y1 = min(int(np.ceil(polygon[:, 1].max())) + 1, height)
    if x1 <= x0 or y1 <= y0:
        return np.full(3, np.nan), 0
    mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
    shifted = np.round(polygon - [x0, y0]).astype(np.int32)
    cv2.fillPoly(mask, [shifted], 1)
    count = int(mask.sum())
    if count == 0:
        return np.full(3, np.nan), 0
    pixels = rgb[y0:y1, x0:x1][mask.astype(bool)]
    return pixels.mean(axis=0, dtype=np.float64), count


@dataclass(frozen=True)
class RoiSeries:
    rgb: np.ndarray
    """float64 [N, 3（領域）, 3（RGB）]。欠測は NaN。"""
    pixels: np.ndarray
    """int [N, 3]。領域の画素数（顔なしは 0）。"""
    snapshot: np.ndarray | None
    """capture で指定したフレームの画像（無ければ None）。"""


def extract_series(
    frames: Iterable[Frame],
    landmarks: np.ndarray,
    present: np.ndarray,
    *,
    capture: int | None = None,
    min_pixels: int = MIN_PIXELS,
) -> RoiSeries:
    """全フレームの 3 領域の平均 RGB を求める。顔が検出されていないフレームと、画素数が足りない領域は欠測。"""
    count = int(present.shape[0])
    rgb_out = np.full((count, len(ROI_NAMES), 3), np.nan)
    pixels = np.zeros((count, len(ROI_NAMES)), dtype=np.int64)
    snapshot: np.ndarray | None = None
    for frame in frames:
        index = frame.index
        if index >= count:
            break
        if index == capture:
            snapshot = frame.rgb.copy()
        if not present[index]:
            continue
        height, width = frame.rgb.shape[:2]
        polygons = roi_polygons(landmarks[index], width, height)
        for column, name in enumerate(ROI_NAMES):
            mean, size = mean_rgb(frame.rgb, polygons[name])
            pixels[index, column] = size
            if size >= min_pixels:
                rgb_out[index, column] = mean
    return RoiSeries(rgb=rgb_out, pixels=pixels, snapshot=snapshot)


def overlay_image(rgb: np.ndarray, landmarks: np.ndarray) -> np.ndarray:
    """使った 3 領域を重ねた確認用の画像（RGB）。"""
    height, width = rgb.shape[:2]
    canvas = rgb.copy()
    layer = rgb.copy()
    colors = {"forehead": (255, 200, 0), "cheek_left": (0, 220, 120), "cheek_right": (0, 160, 255)}
    polygons = roi_polygons(landmarks, width, height)
    for name, polygon in polygons.items():
        shape = np.round(polygon).astype(np.int32)
        cv2.fillPoly(layer, [shape], colors[name])
    canvas = cv2.addWeighted(layer, 0.35, canvas, 0.65, 0)
    for name, polygon in polygons.items():
        cv2.polylines(canvas, [np.round(polygon).astype(np.int32)], True, colors[name], 2)
    return canvas
