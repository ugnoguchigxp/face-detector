"""各フレームの点を、頭に固定した座標系（契約 §10）の mm に直す。

手順:
1. 画素の単位に直す（X = x × 幅、Y = −y × 高さ、Z = −z × 幅）。y は画像では下が正、z は MediaPipe では
   手前が負なので、どちらも反転して +y を上、+z を前方にする。
2. フレームごとに、両瞳孔の距離（3 次元）が正面のフレームの中央値になるよう、拡大縮小を正規化し、
   `mm_per_pixel` を掛けて mm にする（顔とカメラの距離の変化を除く）。
3. 全フレームを、まず標準の顔の形（`fd_common.facemesh.canonical_points`）に剛体で位置合わせして
   向きの基準（MediaPipe の標準の顔の向き）を決める。正面のフレームの平均の形を作り、
   全フレームを改めてその形に位置合わせする（回転と平行移動だけの最小二乗。外れ値の 20% は除いて再計算）。
4. 原点を両瞳孔の中点にし、両瞳孔を結ぶ線が x 軸に平行になるよう、z 軸まわりに回す（roll の補正）。
"""

from __future__ import annotations

import numpy as np
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT, canonical_points
from scipy.spatial.transform import Rotation

TRIM_KEEP = 0.8
PUPIL_L = IRIS_LEFT["center"]
PUPIL_R = IRIS_RIGHT["center"]


def to_head_pixels(landmarks: np.ndarray, width: int, height: int) -> np.ndarray:
    """0〜1 の点 [..., 478, 3] を、+x 右・+y 上・+z 前方の画素の単位にする。"""
    scale = np.array([width, -height, -width], dtype=np.float64)
    return landmarks.astype(np.float64) * scale


def pupil_distance(points: np.ndarray) -> np.ndarray:
    """両瞳孔の距離（3 次元）。"""
    return np.linalg.norm(points[..., PUPIL_L, :] - points[..., PUPIL_R, :], axis=-1)


def _fit(
    moving: np.ndarray, target: np.ndarray, weights: np.ndarray | None = None
) -> tuple[Rotation, np.ndarray, np.ndarray]:
    """moving を target に重ねる回転（と、それぞれの重心）。"""
    if weights is None:
        weights = np.ones(moving.shape[0], dtype=bool)
    moving_center = moving[weights].mean(axis=0)
    target_center = target[weights].mean(axis=0)
    rotation, _ = Rotation.align_vectors(target[weights] - target_center, moving[weights] - moving_center)
    return rotation, moving_center, target_center


def rigid_align(moving: np.ndarray, target: np.ndarray) -> np.ndarray:
    """moving [478, 3] を target に、回転と平行移動だけで重ねた点。外れ値は除いて再計算する。"""
    rotation, moving_center, target_center = _fit(moving, target)
    moved = rotation.apply(moving - moving_center) + target_center
    residual = np.linalg.norm(moved - target, axis=1)
    inliers = residual <= np.quantile(residual, TRIM_KEEP)
    rotation, moving_center, target_center = _fit(moving, target, inliers)
    return rotation.apply(moving - moving_center) + target_center


def level_roll(points: np.ndarray) -> np.ndarray:
    """原点を両瞳孔の中点にし、両瞳孔を結ぶ線が x 軸に平行になるよう z 軸まわりに回す。"""
    centered = points - (points[PUPIL_L] + points[PUPIL_R]) / 2.0
    across = centered[PUPIL_L] - centered[PUPIL_R]
    angle = np.arctan2(across[1], across[0])
    return centered @ Rotation.from_euler("z", -angle).as_matrix().T


def head_frame(points_px: np.ndarray, frontal: np.ndarray, mm_per_pixel: float) -> np.ndarray:
    """画素の点 [F, 478, 3]（`to_head_pixels` の出力）を、頭に固定した座標系の mm にする。

    frontal は、基準の形（正面のフレームの平均）と、拡大縮小の基準を作るフレームの添字（0 〜 F−1）。
    """
    distance = pupil_distance(points_px)
    reference_distance = float(np.median(distance[frontal]))
    scaled = points_px * (reference_distance / distance)[:, None, None] * mm_per_pixel
    standard = canonical_points()
    standard = standard * (reference_distance * mm_per_pixel / float(pupil_distance(standard)))
    first = np.array([rigid_align(points, standard) for points in scaled])
    mean_shape = first[frontal].mean(axis=0)
    second = np.array([rigid_align(points, mean_shape) for points in scaled])
    return np.array([level_roll(points) for points in second])
