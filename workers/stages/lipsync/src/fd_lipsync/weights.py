"""読唇の重みの入手。`ctx.models_dir` に無ければ公開元から取得する（動画や音声は送らない）。"""

from __future__ import annotations

import hashlib
import urllib.request
from collections.abc import Callable
from pathlib import Path

from fd_lipsync.vsr import ModelUnavailable

WEIGHTS_NAME = "vsr_trlrs2lrs3vox2avsp_base.pth"
WEIGHTS_MD5 = "49f770f2c0d8b8d769347ee47ed1648f"
# Auto-AVSR 公式の配布（Google Drive、約 1GB）。認証なしで取得できる。
WEIGHTS_URL = (
    "https://drive.usercontent.google.com/download"
    "?id=1r1kx7l9sWnDOCnaFHIGvOtzuhFyFA88_&export=download&confirm=t"
)
CHUNK = 1 << 20


def md5_of(path: Path) -> str:
    digest = hashlib.md5(usedforsecurity=False)
    with path.open("rb") as handle:
        while chunk := handle.read(CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def download(url: str, destination: Path) -> None:
    """url の内容を destination に書く。"""
    with urllib.request.urlopen(url, timeout=60) as response, destination.open("wb") as handle:
        while chunk := response.read(CHUNK):
            handle.write(chunk)


def ensure_weights(
    models_dir: Path,
    fetch: Callable[[str, Path], None] = download,
    url: str = WEIGHTS_URL,
    expected_md5: str = WEIGHTS_MD5,
) -> Path:
    """重みのファイルを返す。無ければ取得し、MD5 を確かめる。できなければ `ModelUnavailable`。"""
    target = models_dir / WEIGHTS_NAME
    if target.exists():
        return target
    models_dir.mkdir(parents=True, exist_ok=True)
    partial = models_dir / f"{WEIGHTS_NAME}.part"
    try:
        fetch(url, partial)
        checksum = md5_of(partial)
    except Exception as error:
        partial.unlink(missing_ok=True)
        raise ModelUnavailable("読唇の学習済みの重みを取得できませんでした") from error
    if checksum != expected_md5:
        partial.unlink(missing_ok=True)
        raise ModelUnavailable("取得した読唇の重みの検証（MD5）に失敗しました")
    partial.replace(target)
    return target
