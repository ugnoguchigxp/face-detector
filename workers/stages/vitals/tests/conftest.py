from pathlib import Path

import pytest
from fd_common.contract import repo_root

SAMPLE_JOB = repo_root() / "data" / "samples" / "job-self"


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """data/samples/job-self が無ければ、sample の試験は実行しない（報告では「未実施」とする）。"""
    if SAMPLE_JOB.is_dir():
        return
    skip = pytest.mark.skip(reason="data/samples/job-self がありません")
    for item in items:
        if "sample" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def sample_job_dir() -> Path:
    return SAMPLE_JOB
