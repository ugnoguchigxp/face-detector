from pathlib import Path

import pytest
from fd_common.contract import repo_root

SAMPLE = repo_root() / "data" / "samples" / "self.mp4"


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """data/samples/self.mp4 が無ければ、sample の試験は実行しない（報告では「未実施」とする）。"""
    if SAMPLE.is_file():
        return
    skip = pytest.mark.skip(reason="data/samples/self.mp4 がありません")
    for item in items:
        if "sample" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def private_heavy_lock(
    request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """軽い試験は偽の推論器を使うので、他の人の重い試験を待たないよう、別のロックを使う。"""
    if "heavy" not in request.keywords:
        monkeypatch.setenv("FD_HEAVY_LOCK", str(tmp_path / "heavy.lock"))


@pytest.fixture
def sample_video() -> Path:
    return SAMPLE
