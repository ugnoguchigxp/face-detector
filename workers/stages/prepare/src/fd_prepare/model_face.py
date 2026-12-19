"""MediaPipe Face Landmarker を呼ぶだけの薄い層。判断や計算は書かない。"""

from __future__ import annotations

from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

from fd_prepare.types import RawFace


class MediapipeFace:
    def __init__(self, model_path: Path) -> None:
        options = vision.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(model_path)),
            running_mode=vision.RunningMode.VIDEO,
            num_faces=4,
            output_face_blendshapes=True,
            output_facial_transformation_matrixes=True,
        )
        self._landmarker = vision.FaceLandmarker.create_from_options(options)

    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[RawFace]:
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
        result = self._landmarker.detect_for_video(image, timestamp_ms)
        return [
            RawFace(
                landmarks=np.array([[p.x, p.y, p.z] for p in points], dtype=np.float32),
                blendshapes=np.array([c.score for c in categories], dtype=np.float32),
                blendshape_names=tuple(c.category_name for c in categories),
                matrix=np.asarray(matrix, dtype=np.float32),
            )
            for points, categories, matrix in zip(
                result.face_landmarks,
                result.face_blendshapes,
                result.facial_transformation_matrixes,
                strict=True,
            )
        ]

    def close(self) -> None:
        self._landmarker.close()
