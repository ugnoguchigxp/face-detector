"""顔の切り出し（位置合わせ）。

画像は RGB のまま扱う（OpenCV の warpAffine はチャンネルの順を問わない）。
色の変換はこのパッケージのどこでも行わない。
"""

from __future__ import annotations

import cv2
import numpy as np
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT

BOX_SCALE = 1.3


def alignment_matrix(
    eye_a: np.ndarray, eye_b: np.ndarray, center: np.ndarray, side: float, size: int
) -> np.ndarray:
    """元画像（画素）の点を、size x size の切り出しの点に写す 2x3 の行列。

    両目を結ぶ線が水平になるよう center を中心に回し、一辺 side の正方形を size に拡縮する。
    """
    left, right = (eye_a, eye_b) if eye_a[0] <= eye_b[0] else (eye_b, eye_a)
    dx, dy = right - left
    norm = float(np.hypot(dx, dy))
    cos, sin = (dx / norm, dy / norm) if norm > 0 else (1.0, 0.0)
    scale = size / side
    rotation = np.array([[cos, sin], [-sin, cos]]) * scale
    offset = np.array([size / 2.0, size / 2.0]) - rotation @ center
    return np.hstack([rotation, offset[:, None]])


def face_matrix(landmarks: np.ndarray, box: np.ndarray, width: int, height: int, size: int) -> np.ndarray:
    """1 フレームの顔の点と枠（0〜1）から、切り出しの行列を作る。"""
    scale = np.array([width, height], dtype=np.float64)
    x0, y0, x1, y1 = (float(v) for v in box)
    side = BOX_SCALE * max((x1 - x0) * width, (y1 - y0) * height)
    if not np.isfinite(side) or side <= 0:
        raise ValueError("face box is empty")
    center = np.array([(x0 + x1) / 2.0, (y0 + y1) / 2.0]) * scale
    eye_a = landmarks[IRIS_RIGHT["center"], :2].astype(np.float64) * scale
    eye_b = landmarks[IRIS_LEFT["center"], :2].astype(np.float64) * scale
    return alignment_matrix(eye_a, eye_b, center, side, size)


def crop_face(rgb: np.ndarray, landmarks: np.ndarray, box: np.ndarray, size: int) -> np.ndarray:
    """顔を 1.3 倍の正方形で切り出し、両目が水平になるよう回して size x size にする。"""
    height, width = rgb.shape[:2]
    matrix = face_matrix(landmarks, box, width, height, size)
    return cv2.warpAffine(
        rgb, matrix, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0
    )
