"""重い推論を、同じ PC の中で同時に1つだけにする（メモリの奪い合いを防ぐ）。"""

from __future__ import annotations

import os
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from filelock import FileLock


def lock_path() -> Path:
    override = os.environ.get("FD_HEAVY_LOCK")
    return Path(override) if override else Path(tempfile.gettempdir()) / "face-detector-heavy.lock"


@contextmanager
def heavy_lock(timeout: float = -1) -> Iterator[None]:
    """モデルの読み込みから推論の終わりまでを囲む。他のプロセスが使っている間は待つ。"""
    with FileLock(str(lock_path()), timeout=timeout):
        yield
