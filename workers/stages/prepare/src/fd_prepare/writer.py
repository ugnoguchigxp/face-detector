"""meta.json、facetrack.npz、keyframes の書き出し（契約どおりかを確かめてから書く）。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from fd_common.contract import validation_errors
from fd_common.prepare import check_facetrack

FACETRACK_ARRAYS = (
    "t",
    "present",
    "landmarks",
    "blendshapes",
    "blendshape_names",
    "head_matrix",
    "head_euler",
    "box",
    "shoulders",
)


def build_meta(video: dict[str, Any], *, subject_present_ratio: float, face_count_max: int) -> dict[str, Any]:
    return {
        "version": 1,
        "durationSec": float(video["durationSec"]),
        "frameCount": int(video["frameCount"]),
        "fps": float(video["fps"]),
        "width": int(video["width"]),
        "height": int(video["height"]),
        "hasAudio": bool(video["hasAudio"]),
        "videoCodec": str(video["videoCodec"]),
        "bitrateKbps": video["bitrateKbps"],
        "subjectPresentRatio": float(subject_present_ratio),
        "faceCountMax": int(face_count_max),
    }


def write_validated_json(path: Path, schema: str, value: Any) -> None:
    errors = validation_errors(schema, value)
    if errors:
        raise ValueError(f"{path.name} violates the {schema} contract: " + "; ".join(errors[:5]))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def write_facetrack(path: Path, arrays: dict[str, np.ndarray]) -> None:
    """契約に載っている配列だけを書く（付随の計算結果は書かない）。"""
    selected = {name: arrays[name] for name in FACETRACK_ARRAYS}
    problems = check_facetrack(selected)
    if problems:
        raise ValueError("facetrack.npz violates the contract: " + "; ".join(problems))
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, **selected)


def write_jpeg(path: Path, rgb: np.ndarray, quality: int = 90) -> None:
    # 空の画像は OpenCV が例外にする。
    _, encoded = cv2.imencode(
        ".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, quality]
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encoded.tobytes())
