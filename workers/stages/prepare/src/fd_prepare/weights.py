"""モデルの重みの入手。`ctx.models_dir`（data/models/prepare）に無ければダウンロードする。"""

from __future__ import annotations

import os
import urllib.request
from collections.abc import Callable
from pathlib import Path

BASE_URL = "https://storage.googleapis.com/mediapipe-models"
FACE_MODEL = (
    "face_landmarker.task",
    f"{BASE_URL}/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
)
POSE_MODEL = (
    "pose_landmarker_lite.task",
    f"{BASE_URL}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
)


def _download(url: str, destination: Path) -> None:
    with urllib.request.urlopen(url, timeout=120) as response, destination.open("wb") as out:
        while chunk := response.read(1 << 20):
            out.write(chunk)


def ensure_model(
    models_dir: Path, name: str, url: str, fetch: Callable[[str, Path], None] = _download
) -> Path:
    """重みのファイルのパスを返す。無ければ一時ファイルに書いてから名前を変える（途中で止まっても壊れない）。"""
    target = models_dir / name
    if target.is_file() and target.stat().st_size > 0:
        return target
    models_dir.mkdir(parents=True, exist_ok=True)
    temporary = models_dir / f"{name}.{os.getpid()}.part"
    try:
        fetch(url, temporary)
        if not temporary.is_file() or temporary.stat().st_size == 0:
            raise RuntimeError(f"downloaded model is empty: {url}")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return target
