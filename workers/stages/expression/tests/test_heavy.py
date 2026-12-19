"""モデルを実際に読み込む試験（`wp-check P4 --heavy`）。"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import repo_root
from fd_common.heavy import heavy_lock
from fd_common.testing import run_main

from fd_expression.__main__ import main
from fd_expression.labels import LABELS, reorder
from fd_expression.model_emotion import load_emotion_model

MODELS_DIR = repo_root() / "data" / "models" / "expression"
SAMPLE_JOB = repo_root() / "data" / "samples" / "job-self"
SAMPLE_VIDEO = repo_root() / "data" / "samples" / "self.mp4"


@pytest.mark.heavy
def test_real_model_returns_probabilities_and_valence_arousal() -> None:
    with heavy_lock():
        model = load_emotion_model(MODELS_DIR)
        grey = np.full((model.input_size, model.input_size, 3), 128, dtype=np.uint8)
        probs, valence_arousal = model.predict([grey, grey])
    assert probs.shape == (2, 8) and valence_arousal.shape == (2, 2)
    assert probs.sum(axis=1) == pytest.approx(1.0, abs=1e-4)
    assert (probs >= 0).all()
    assert sorted(reorder(probs, model.labels).shape) == [2, 8]
    assert set(model.labels) >= {"Neutral", "Happiness", "Contempt"}
    assert len(LABELS) == len(model.labels)
    assert np.isfinite(valence_arousal).all()
    assert (np.abs(valence_arousal) <= 1.5).all()


@pytest.mark.heavy
@pytest.mark.sample
@pytest.mark.skipif(
    not (SAMPLE_JOB.is_dir() and SAMPLE_VIDEO.is_file()), reason="data/samples/job-self と self.mp4 が無い"
)
def test_stage_on_the_real_sample(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    job_dir = tmp_path / "job"
    shutil.copytree(SAMPLE_JOB, job_dir, ignore=shutil.ignore_patterns("expression"))
    manifest_path = job_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.update(
        jobDir=str(job_dir),
        dataDir=str(tmp_path),
        modelsDir=str(repo_root() / "data" / "models"),
        videoPath=str(SAMPLE_VIDEO),
    )
    manifest["scopes"] = sorted({*manifest["scopes"], "expression"})
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    result = run_main("expression", main, job_dir)
    with capsys.disabled():
        print(json.dumps({"metrics": result["metrics"], "segments": result["segments"]}, ensure_ascii=False))
    assert result["status"] in {"ok", "skipped"}, result["message"]
