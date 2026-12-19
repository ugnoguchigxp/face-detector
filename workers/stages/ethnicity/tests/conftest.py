from pathlib import Path

import pytest


@pytest.fixture(autouse=True)
def private_heavy_lock(
    request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """軽い試験は偽の推論器を使うので、他の人の重い試験を待たないよう、別のロックを使う。"""
    if "heavy" not in request.keywords:
        monkeypatch.setenv("FD_HEAVY_LOCK", str(tmp_path / "heavy.lock"))
