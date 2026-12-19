"""使うフレームの選択と、顔の切り出し。顔の検出はやり直さない（前処理の枠を使う）。"""

from __future__ import annotations

from collections.abc import Callable, Iterable

import numpy as np
from fd_common.prepare import PrepareData
from fd_common.video import Frame, iter_frames
from PIL import Image

MAX_FRAMES = 8
MIN_FRAMES = 3
MAX_ANGLE_DEG = 15.0
"""正面に近いとみなす |yaw|、|pitch| の上限（度）。"""
CROP_MARGIN = 1.25
"""顔の枠（前処理）の長い方の辺に対する、切り出す正方形の一辺の倍率。"""
INPUT_SIZE = 224
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def select_frames(prep: PrepareData, limit: int = MAX_FRAMES) -> list[int]:
    """品質が使える区間の、正面に近いフレームの番号。候補から時間的に均等に最大 limit 枚。"""
    yaw = prep.head_euler[:, 0]
    pitch = prep.head_euler[:, 1]
    with np.errstate(invalid="ignore"):
        frontal = (np.abs(yaw) < MAX_ANGLE_DEG) & (np.abs(pitch) < MAX_ANGLE_DEG)
    boxed = np.isfinite(prep.box).all(axis=1)
    candidates = np.flatnonzero(prep.usable_mask() & frontal & boxed)
    if len(candidates) <= limit:
        return [int(i) for i in candidates]
    positions = np.linspace(0, len(candidates) - 1, limit).round().astype(int)
    return [int(candidates[p]) for p in positions]


def crop_face(rgb: np.ndarray, box: np.ndarray) -> np.ndarray:
    """顔の枠（0〜1）を中心に、CROP_MARGIN 倍の正方形を切り出して INPUT_SIZE 四方にする。

    画像の外にはみ出す部分は黒で埋める。戻りは uint8 [INPUT_SIZE, INPUT_SIZE, 3]。
    """
    height, width = rgb.shape[:2]
    x0, y0, x1, y1 = (
        float(box[0]) * width,
        float(box[1]) * height,
        float(box[2]) * width,
        float(box[3]) * height,
    )
    side = max(x1 - x0, y1 - y0, 1.0) * CROP_MARGIN
    left = round((x0 + x1) / 2 - side / 2)
    top = round((y0 + y1) / 2 - side / 2)
    size = max(round(side), 1)
    canvas = np.zeros((size, size, 3), dtype=np.uint8)
    src_x0, src_y0 = max(left, 0), max(top, 0)
    src_x1, src_y1 = min(left + size, width), min(top + size, height)
    if src_x1 > src_x0 and src_y1 > src_y0:
        canvas[src_y0 - top : src_y1 - top, src_x0 - left : src_x1 - left] = rgb[src_y0:src_y1, src_x0:src_x1]
    resized = Image.fromarray(canvas).resize((INPUT_SIZE, INPUT_SIZE), Image.Resampling.BICUBIC)
    return np.asarray(resized, dtype=np.uint8)


def to_model_input(crops: Iterable[np.ndarray]) -> np.ndarray:
    """切り出した顔 → 正規化した float32 [N, 3, INPUT_SIZE, INPUT_SIZE]。"""
    stacked = np.stack(list(crops)).astype(np.float32) / 255.0
    return np.ascontiguousarray(((stacked - MEAN) / STD).transpose(0, 3, 1, 2))


def read_faces(
    video_path: object,
    prep: PrepareData,
    indices: list[int],
    reader: Callable[..., Iterable[Frame]] = iter_frames,
) -> tuple[list[int], np.ndarray]:
    """選んだフレームの画素を読み、顔を切り出す。読めたフレームの番号と、モデルの入力を返す。"""
    if not indices:
        return [], np.zeros((0, 3, INPUT_SIZE, INPUT_SIZE), dtype=np.float32)
    wanted = set(indices)
    found: list[int] = []
    crops: list[np.ndarray] = []
    for frame in reader(video_path, stop=max(indices) + 1):
        if frame.index in wanted:
            found.append(frame.index)
            crops.append(crop_face(frame.rgb, prep.box[frame.index]))
    if not crops:
        return [], np.zeros((0, 3, INPUT_SIZE, INPUT_SIZE), dtype=np.float32)
    return found, to_model_input(crops)
