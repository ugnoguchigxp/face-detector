"""実物の前処理の出力（data/samples/job-self）を使う試験。無ければスキップする。"""

import json
import shutil
from pathlib import Path

import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.testing import run_main

from fd_voice.__main__ import analyse

SAMPLE_JOB = repo_root() / "data" / "samples" / "job-self"


@pytest.mark.sample
@pytest.mark.skipif(not (SAMPLE_JOB / "stages" / "prepare" / "audio.wav").exists(), reason="no sample job")
def test_sample_job_without_model(tmp_path: Path) -> None:
    job = tmp_path / "job"
    shutil.copytree(SAMPLE_JOB, job)
    manifest_path = job / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.update(jobDir=str(job), dataDir=str(tmp_path), modelsDir=str(tmp_path / "models"))
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    def unavailable(_dir: Path):
        raise RuntimeError("model skipped in this test")

    result = run_main("voice", lambda ctx: analyse(ctx, unavailable), job)
    assert result["status"] in ("ok", "skipped")
    assert validation_errors("stage-result", result) == []
