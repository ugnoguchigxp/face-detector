"""モデルの重みの入手。data/models/expression/ に置く（リポジトリには入れない）。"""

from __future__ import annotations

import hashlib
import os
import urllib.request
from collections.abc import Callable
from importlib.metadata import version
from pathlib import Path

MODEL_NAME = "enet_b0_8_va_mtl"
WEIGHTS_URL = (
    "https://github.com/HSE-asavchenko/face-emotion-recognition/blob/main/models/"
    f"affectnet_emotions/onnx/{MODEL_NAME}.onnx?raw=true"
)
WEIGHTS_SHA256 = "c43e056ad388d4a8dc911832b8291435b2af537f967e5870ebd731574ec7e812"

Fetch = Callable[[str, Path], None]


class ModelUnavailableError(RuntimeError):
    """重みが無く、入手もできなかった。"""


def _fetch(url: str, destination: Path) -> None:
    urllib.request.urlretrieve(url, destination)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def ensure_weights(
    models_dir: Path, *, fetch: Fetch = _fetch, sha256: str = WEIGHTS_SHA256, url: str = WEIGHTS_URL
) -> Path:
    """重みのファイルの場所を返す。無ければ取得し、内容を確かめてから置く。"""
    target = models_dir / f"{MODEL_NAME}.onnx"
    if target.is_file():
        return target
    models_dir.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(".onnx.part")
    try:
        fetch(url, temporary)
        if _sha256(temporary) != sha256:
            raise ModelUnavailableError("取得した重みのハッシュが想定と違います")
        os.replace(temporary, target)
    except ModelUnavailableError:
        raise
    except Exception as error:
        raise ModelUnavailableError(f"モデルの重みを取得できません: {type(error).__name__}") from error
    finally:
        temporary.unlink(missing_ok=True)
    return target


def library_version() -> str:
    return f"hsemotion-onnx {version('hsemotion-onnx')}"
