"""髪の領域。分割モデル（入力 256×256）の確率の取り出しと、画素への戻し。"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
from PIL import Image

MODEL_SIZE = 256
HAIR_PROBABILITY = 0.7
MIN_AREA_RATIO = 0.05  # 顔の枠の面積に対する、髪の領域の面積の下限
# 顔の枠を広げた範囲（他の人の髪や背景を除く）。枠の幅・高さに対する比。
PAD_SIDE, PAD_TOP, PAD_BOTTOM = 0.5, 0.6, 0.2

HairSegmenter = Callable[[np.ndarray], np.ndarray]
"""256×256 の RGB（uint8）→ 髪の確率（float32、256×256、0〜1）。"""


def resize_rgb(rgb: np.ndarray) -> np.ndarray:
    return np.asarray(Image.fromarray(rgb).resize((MODEL_SIZE, MODEL_SIZE), Image.Resampling.BILINEAR))


def upscale_probability(probability: np.ndarray, height: int, width: int) -> np.ndarray:
    """確率のマスクを元の大きさに戻す。最近傍ではなく線形補間。"""
    image = Image.fromarray(np.asarray(probability, dtype=np.float32), mode="F")
    return np.asarray(image.resize((width, height), Image.Resampling.BILINEAR), dtype=np.float32)


def head_window(box: np.ndarray, height: int, width: int) -> tuple[slice, slice]:
    """顔の枠（0〜1）を広げた範囲（行, 列）。"""
    x0, y0, x1, y1 = (float(value) for value in box)
    box_w, box_h = x1 - x0, y1 - y0
    left = max(0, int(np.floor((x0 - PAD_SIDE * box_w) * width)))
    right = min(width, int(np.ceil((x1 + PAD_SIDE * box_w) * width)))
    top = max(0, int(np.floor((y0 - PAD_TOP * box_h) * height)))
    bottom = min(height, int(np.ceil((y1 + PAD_BOTTOM * box_h) * height)))
    return slice(top, bottom), slice(left, right)


def hair_mask(rgb: np.ndarray, box: np.ndarray, segmenter: HairSegmenter) -> np.ndarray | None:
    """髪の領域（bool、画像と同じ大きさ）。顔の枠の面積の 5% 未満なら None（帽子、坊主頭、画面外）。"""
    height, width = rgb.shape[:2]
    probability = upscale_probability(segmenter(resize_rgb(rgb)), height, width)
    mask = np.zeros((height, width), dtype=bool)
    rows, cols = head_window(box, height, width)
    mask[rows, cols] = probability[rows, cols] >= HAIR_PROBABILITY
    face_area = max(float(box[2] - box[0]) * width * float(box[3] - box[1]) * height, 1.0)
    return mask if mask.sum() / face_area >= MIN_AREA_RATIO else None
