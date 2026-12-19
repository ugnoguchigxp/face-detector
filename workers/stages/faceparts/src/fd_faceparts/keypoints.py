"""特徴点の取り出し。番号の表は `fd_common.facemesh` が正本（ここでは書かない）。"""

from __future__ import annotations

import numpy as np
from fd_common.facemesh import AUX_LANDMARKS, KEYPOINT_LANDMARKS, named_points


def extract(points: np.ndarray) -> tuple[dict[str, np.ndarray], dict[str, np.ndarray]]:
    """点 [F, 478, 3] から、名前付きの特徴点と補助の点（それぞれ [F, 3]）を取り出す。"""
    return named_points(points), named_points(points, AUX_LANDMARKS)


def median_keypoints(key: dict[str, np.ndarray], rows: np.ndarray) -> dict[str, list[float]]:
    """rows のフレームの中央値を、契約の特徴点の順に [x, y, z]（mm、小数 3 位）で返す。"""
    return {
        name: [round(float(value), 3) + 0.0 for value in np.median(key[name][rows], axis=0)]
        for name in KEYPOINT_LANDMARKS
    }
