"""モデルの重みの入手。`ctx.models_dir`（data/models/ethnicity）に無ければダウンロードして検証する。"""

from __future__ import annotations

import hashlib
import os
import urllib.request
from collections.abc import Callable
from pathlib import Path

REPOSITORY = "wesjos/fairface-arrowhead-cnano-race7-224"
REVISION = "62db43b86c4dc97ea8fd6712645e621b0f779812"
WEIGHTS_URL = f"https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/model.pt"
WEIGHTS_NAME = "fairface-race7-cnano-224.pt"
WEIGHTS_SHA256 = "7c3262f5c9962161d697b8a6f6dff0672818871518f4799fca1e73608b1ce7c3"

MODEL_NAME = "FairFace race7 ConvNeXt-Nano (wesjos/fairface-arrowhead-cnano-race7-224)"
MODEL_LICENSE = "CC-BY-4.0"
MODEL_SOURCE = f"https://huggingface.co/{REPOSITORY}"


class ModelUnavailableError(Exception):
    """重みを入手できない、または期待したものと違う。"""


def _download(url: str, destination: Path) -> None:
    with urllib.request.urlopen(url, timeout=120) as response, destination.open("wb") as out:
        while chunk := response.read(1 << 20):
            out.write(chunk)


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def ensure_weights(
    models_dir: Path,
    fetch: Callable[[str, Path], None] = _download,
    url: str = WEIGHTS_URL,
    expected_sha256: str = WEIGHTS_SHA256,
) -> Path:
    """重みのファイルのパスを返す。無ければ一時ファイルに取得し、ハッシュを確かめてから名前を変える。"""
    target = models_dir / WEIGHTS_NAME
    if target.is_file() and sha256_of(target) == expected_sha256:
        return target
    models_dir.mkdir(parents=True, exist_ok=True)
    temporary = models_dir / f"{WEIGHTS_NAME}.{os.getpid()}.part"
    try:
        try:
            fetch(url, temporary)
        except (OSError, ValueError) as error:
            raise ModelUnavailableError(f"could not download the weights: {error}") from error
        if not temporary.is_file() or sha256_of(temporary) != expected_sha256:
            raise ModelUnavailableError("downloaded weights do not match the expected checksum")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return target
