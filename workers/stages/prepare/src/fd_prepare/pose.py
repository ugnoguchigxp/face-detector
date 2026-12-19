"""顔の変換行列 → 頭の向き（yaw・pitch・roll、度）。契約 §5 の符号。

MediaPipe の変換行列は、標準の顔（x: 画面の右、y: 上、z: カメラ側）をカメラ空間に置く。
`fd_common.synthetic.rotation` と同じ R = Ry(yaw) · Rx(-pitch) · Rz(-roll) として分解する。
"""

from __future__ import annotations

import numpy as np


def normalize_matrices(matrices: np.ndarray) -> np.ndarray:
    """平行移動が下の行にある（転置された）行列を、最後の列に直す。"""
    m = np.array(matrices, dtype=np.float64)
    transposed = np.abs(m[..., 3, :3]).sum(axis=-1) > 1e-6
    transposed &= np.abs(m[..., :3, 3]).sum(axis=-1) < 1e-6
    if m.ndim == 2:
        return m.T if transposed else m
    m[transposed] = np.swapaxes(m[transposed], -1, -2)
    return m


def euler_from_matrices(matrices: np.ndarray) -> np.ndarray:
    """4x4 の行列（[N, 4, 4]）から [N, 3]（yaw, pitch, roll。度。float32）を求める。NaN の行は NaN。"""
    rotation = np.asarray(matrices, dtype=np.float64).reshape(-1, 4, 4)[:, :3, :3]
    # 拡大縮小が含まれていても向きだけを取り出す。
    with np.errstate(invalid="ignore", divide="ignore"):
        rotation = rotation / np.linalg.norm(rotation, axis=1, keepdims=True)
        yaw = np.arctan2(rotation[:, 0, 2], rotation[:, 2, 2])
        pitch = -np.arcsin(np.clip(-rotation[:, 1, 2], -1.0, 1.0))
        roll = -np.arctan2(rotation[:, 1, 0], rotation[:, 1, 1])
    return np.degrees(np.stack([yaw, pitch, roll], axis=1)).astype(np.float32)
