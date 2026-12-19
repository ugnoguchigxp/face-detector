"""段階の内部で受け渡すデータの型（推論器が返す生の検出結果など）。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

import numpy as np


@dataclass(frozen=True)
class RawFace:
    """顔の推論器が返す、1つの顔の生の結果。左右はモデルが返したまま。"""

    landmarks: np.ndarray
    """float32 [478, 3]。x・y は画像に対する 0〜1。"""
    blendshapes: np.ndarray
    """float32 [52]。モデルが返した順。"""
    blendshape_names: tuple[str, ...]
    matrix: np.ndarray
    """顔の変換行列 4x4（MediaPipe が返したまま）。"""


class FaceDetector(Protocol):
    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[RawFace]: ...


class PoseDetector(Protocol):
    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[np.ndarray]:
        """人ごとの肩 float32 [2, 3]（左肩・右肩の x、y、可視度。左右はモデルが返したまま）。"""
        ...


@dataclass
class Detectors:
    face: FaceDetector
    pose: PoseDetector
    close: Callable[[], None] = lambda: None
    models: list[dict[str, str]] = field(default_factory=list)
    """`StageContext.model` に渡す記録（name, version, license, source）。"""


@dataclass
class FrameScan:
    """1フレームの検出結果。**全員分**を、対象者が決まるまで一時的にメモリだけに持つ。"""

    faces: list[RawFace]
    boxes: np.ndarray
    """float32 [k, 4]（x0, y0, x1, y1。0〜1）。"""
    brightness: np.ndarray
    """float32 [k]。顔の枠の中の平均輝度（0〜255）。"""
    poses: list[np.ndarray]


@dataclass
class Scan:
    frames: list[FrameScan]
    t: np.ndarray
    aborted: bool = False
    """対象者が曖昧と分かった時点で走査を打ち切った。"""
    face_count_max: int = 0
