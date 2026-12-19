"""既定の推論器を開く（重みの入手と、2つの推論器の組み立てだけ）。"""

from __future__ import annotations

from pathlib import Path

from fd_prepare.model_face import MediapipeFace
from fd_prepare.model_pose import MediapipePose
from fd_prepare.types import Detectors
from fd_prepare.weights import FACE_MODEL, POSE_MODEL, ensure_model


def open_detectors(models_dir: Path) -> Detectors:
    face_path = ensure_model(models_dir, *FACE_MODEL)
    pose_path = ensure_model(models_dir, *POSE_MODEL)
    face, pose = MediapipeFace(face_path), MediapipePose(pose_path)

    def close() -> None:
        face.close()
        pose.close()

    return Detectors(
        face=face,
        pose=pose,
        close=close,
        models=[
            {
                "name": "MediaPipe Face Landmarker (float16)",
                "version": "1",
                "license": "Apache-2.0",
                "source": FACE_MODEL[1],
            },
            {
                "name": "MediaPipe Pose Landmarker lite (float16)",
                "version": "1",
                "license": "Apache-2.0",
                "source": POSE_MODEL[1],
            },
        ],
    )
