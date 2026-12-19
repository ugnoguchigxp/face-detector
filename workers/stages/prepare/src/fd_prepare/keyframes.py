"""代表フレームの選択と切り出し。"""

from __future__ import annotations

import cv2
import numpy as np

MAX_KEYFRAMES = 8
CROP_SCALE = 1.6
OTHER_FACE_MARGIN = 1.2


def select_keyframes(
    t: np.ndarray, head_euler: np.ndarray, usable: np.ndarray, max_count: int = MAX_KEYFRAMES
) -> list[int]:
    """使えるフレームを時刻で等分し、各区間で最も正面に近い（|yaw| + |pitch| が小さい）フレームを選ぶ。"""
    candidates = np.flatnonzero(usable)
    if len(candidates) == 0:
        return []
    bins = min(max_count, len(candidates))
    edges = np.linspace(t[candidates[0]], t[candidates[-1]], bins + 1)
    slot = np.minimum(np.searchsorted(edges, t[candidates], side="right") - 1, bins - 1)
    deviation = np.abs(head_euler[candidates, 0]) + np.abs(head_euler[candidates, 1])
    deviation = np.where(np.isfinite(deviation), deviation, np.inf)
    chosen = []
    for index in range(bins):
        members = np.flatnonzero(slot == index)
        if len(members):
            chosen.append(int(candidates[members[np.argmin(deviation[members])]]))
    return chosen


def expand_box(box: np.ndarray, scale: float = CROP_SCALE) -> np.ndarray:
    """枠を中心から scale 倍に広げ、0〜1 に収める。"""
    center = np.array([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])
    half = np.array([(box[2] - box[0]) / 2, (box[3] - box[1]) / 2]) * scale
    return np.clip(np.concatenate([center - half, center + half]), 0.0, 1.0).astype(np.float32)


def blur_regions(
    image: np.ndarray, boxes: list[np.ndarray], origin: tuple[int, int], size: tuple[int, int]
) -> None:
    """image（全体の画像の一部）の中で、boxes（0〜1。全体の画像に対する枠）と重なる領域をぼかす。"""
    full_w, full_h = size
    for box in boxes:
        grown = expand_box(box, OTHER_FACE_MARGIN)
        x0 = max(int(grown[0] * full_w) - origin[0], 0)
        y0 = max(int(grown[1] * full_h) - origin[1], 0)
        x1 = min(int(np.ceil(grown[2] * full_w)) - origin[0], image.shape[1])
        y1 = min(int(np.ceil(grown[3] * full_h)) - origin[1], image.shape[0])
        if x1 <= x0 or y1 <= y0:
            continue
        kernel = max(3, (min(x1 - x0, y1 - y0) // 2) | 1)
        image[y0:y1, x0:x1] = cv2.GaussianBlur(image[y0:y1, x0:x1], (kernel, kernel), 0)


def crop_keyframe(
    rgb: np.ndarray, subject_box: np.ndarray, other_boxes: list[np.ndarray]
) -> tuple[np.ndarray, np.ndarray]:
    """対象者の顔の枠（1.6 倍）で切り出す。他の顔の枠が入る領域はぼかす。(画像, 領域) を返す。"""
    height, width = rgb.shape[:2]
    region = expand_box(subject_box)
    x0, y0 = int(region[0] * width), int(region[1] * height)
    x1, y1 = max(int(np.ceil(region[2] * width)), x0 + 1), max(int(np.ceil(region[3] * height)), y0 + 1)
    crop = rgb[y0:y1, x0:x1].copy()
    blur_regions(crop, other_boxes, (x0, y0), (width, height))
    return crop, region
