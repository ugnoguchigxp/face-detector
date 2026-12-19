"""MediaPipe Pose Landmarker を呼ぶだけの薄い層。判断や計算は書かない。"""

from __future__ import annotations

from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

LEFT_SHOULDER, RIGHT_SHOULDER = 11, 12


class MediapipePose:
    def __init__(self, model_path: Path) -> None:
        options = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(model_path)),
            running_mode=vision.RunningMode.VIDEO,
            num_poses=4,
        )
        self._landmarker = vision.PoseLandmarker.create_from_options(options)

    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[np.ndarray]:
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
        result = self._landmarker.detect_for_video(image, timestamp_ms)
        return [
            np.array(
                [[points[i].x, points[i].y, points[i].visibility] for i in (LEFT_SHOULDER, RIGHT_SHOULDER)],
                dtype=np.float32,
            )
            for points in result.pose_landmarks
        ]

    def close(self) -> None:
        self._landmarker.close()
