"""対象者の顔だけを取り出して facetrack.npz の配列にする（純粋な計算）。

対象者以外の顔の点・表情係数・変換行列は、ここで捨てる。
"""

from __future__ import annotations

import numpy as np
from fd_common.facemesh import BLENDSHAPE_NAMES

from fd_prepare.pose import euler_from_matrices, normalize_matrices
from fd_prepare.sides import blendshapes_swapped, shoulders_swapped, swap_blendshape_sides
from fd_prepare.types import Scan

MAX_SHOULDER_DISTANCE = 1.5
"""肩の中心と顔の中心の横の距離の上限（顔の幅に対する比）。これより離れた人の肩は対象者のものではない。"""


def pick_shoulders(poses: list[np.ndarray], box: np.ndarray) -> np.ndarray | None:
    """対象者の顔の真下に最も近い人の肩を選ぶ。"""
    center, width = (box[0] + box[2]) / 2, max(float(box[2] - box[0]), 1e-6)
    best, best_distance = None, MAX_SHOULDER_DISTANCE
    for shoulders in poses:
        if not np.isfinite(shoulders).all():
            continue
        distance = abs(float(shoulders[:, 0].mean()) - center) / width
        if distance <= best_distance:
            best, best_distance = shoulders, distance
    return best


def assemble(scan: Scan, assignment: np.ndarray) -> dict[str, np.ndarray]:
    """フレームごとの対象者の顔の番号から、契約 §5 の配列を作る。`brightness` も含む（npz には書かない）。"""
    count = len(scan.frames)
    nan = np.float32(np.nan)
    landmarks = np.full((count, 478, 3), nan, dtype=np.float32)
    blendshapes = np.full((count, len(BLENDSHAPE_NAMES)), nan, dtype=np.float32)
    matrix = np.full((count, 4, 4), nan, dtype=np.float32)
    box = np.full((count, 4), nan, dtype=np.float32)
    shoulders = np.full((count, 2, 3), nan, dtype=np.float32)
    brightness = np.full(count, nan, dtype=np.float32)
    names: tuple[str, ...] | None = None
    for index, (frame, chosen) in enumerate(zip(scan.frames, assignment, strict=True)):
        if chosen < 0:
            continue
        face = frame.faces[chosen]
        if names is None:
            names = face.blendshape_names
        elif face.blendshape_names != names:
            raise ValueError("blendshape names changed during the video")
        landmarks[index] = face.landmarks
        blendshapes[index] = face.blendshapes
        matrix[index] = normalize_matrices(face.matrix)
        box[index] = frame.boxes[chosen]
        brightness[index] = frame.brightness[chosen]
        picked = pick_shoulders(frame.poses, frame.boxes[chosen])
        if picked is not None:
            shoulders[index] = np.clip(picked, 0.0, 1.0)
    if names is None or sorted(names) != sorted(BLENDSHAPE_NAMES):
        raise ValueError("the model returned unexpected blendshape names")
    if blendshapes_swapped(landmarks, blendshapes, names):
        blendshapes = swap_blendshape_sides(blendshapes, names)
    if shoulders_swapped(shoulders):
        shoulders = shoulders[:, ::-1].copy()
    return {
        "t": scan.t,
        "present": assignment >= 0,
        "landmarks": landmarks,
        "blendshapes": blendshapes,
        "blendshape_names": np.asarray(names),
        "head_matrix": matrix,
        "head_euler": euler_from_matrices(matrix),
        "box": box,
        "shoulders": shoulders,
        "brightness": brightness,
    }
