"""モデルの重みの入手。`ctx.models_dir`（data/models/appearance）に無ければダウンロードする。"""

from __future__ import annotations

import os
import urllib.request
from collections.abc import Callable
from pathlib import Path

SEGMENTER_NAME = "selfie_multiclass_256x256.tflite"
SEGMENTER_URL = (
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/"
    "selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite"
)


class ModelUnavailableError(RuntimeError):
    """モデルの重みを入手できない、または読み込めない。"""


def _download(url: str, destination: Path) -> None:
    with urllib.request.urlopen(url, timeout=120) as response, destination.open("wb") as out:
        while chunk := response.read(1 << 20):
            out.write(chunk)


def ensure_model(
    models_dir: Path,
    name: str = SEGMENTER_NAME,
    url: str = SEGMENTER_URL,
    fetch: Callable[[str, Path], None] = _download,
) -> Path:
    """重みのファイルのパスを返す。無ければ一時ファイルに書いてから名前を変える（途中で止まっても壊れない）。"""
    target = models_dir / name
    if target.is_file() and target.stat().st_size > 0:
        return target
    temporary = models_dir / f"{name}.{os.getpid()}.part"
    try:
        models_dir.mkdir(parents=True, exist_ok=True)
        fetch(url, temporary)
        if not temporary.is_file() or temporary.stat().st_size == 0:
            raise ModelUnavailableError(f"downloaded model is empty: {url}")
        os.replace(temporary, target)
    except OSError as error:
        raise ModelUnavailableError(f"cannot fetch model: {url}: {error}") from error
    finally:
        temporary.unlink(missing_ok=True)
    return target
