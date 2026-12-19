"""実物のモデルを動かす試験（`wp-check.ts P6 --heavy`）。初回はモデルの取得に時間がかかる。"""

import json
from pathlib import Path

import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.heavy import heavy_lock
from fd_common.synthetic import read_wav
from fd_common.testing import run_main, set_stage_result, synthetic_job

from fd_voice import emotion
from fd_voice.__main__ import analyse, load_classifier

SAY_EN = repo_root() / "fixtures" / "audio" / "say-en.wav"
MODELS_DIR = repo_root() / "data" / "models" / "voice"


@pytest.mark.heavy
def test_emotion2vec_returns_a_probability_distribution() -> None:
    samples = read_wav(SAY_EN)
    with heavy_lock():
        classifier = load_classifier(MODELS_DIR)
        labels, scores = classifier(samples)
    distribution = emotion.to_distribution(labels, scores)
    assert distribution is not None
    assert set(distribution) == set(emotion.EMOTIONS)
    assert sum(distribution.values()) == pytest.approx(1.0, abs=1e-3)
    assert sum(float(score) for score in scores) == pytest.approx(1.0, abs=1e-3)


@pytest.mark.heavy
def test_stage_runs_with_the_real_model(tmp_path: Path) -> None:
    samples = read_wav(SAY_EN)
    job = synthetic_job(tmp_path, audio=samples)
    duration = samples.shape[0] / 16000
    speech = json.loads(
        (repo_root() / "fixtures" / "job-synthetic" / "stages" / "speech" / "result.json").read_text()
    )
    speech["segments"] = [
        {"kind": "speech.utterance", "t0": 0.0, "t1": duration, "label": "x", "confidence": 0.9, "data": {}}
    ]
    set_stage_result(job, "speech", speech)
    result = run_main("voice", lambda ctx: analyse(ctx, lambda _dir: load_classifier(MODELS_DIR)), job)
    assert result["status"] == "ok", result["message"]
    assert validation_errors("stage-result", result) == []
    metrics = {m["key"]: m for m in result["metrics"]}
    dominant = metrics["voice.emotion_dominant"]
    assert dominant["value"] in set(emotion.EMOTIONS) - set(emotion.NOT_DOMINANT)
    assert sum(dominant["detail"]["distribution"].values()) == pytest.approx(1.0, abs=1e-3)
    assert metrics["voice.pitch_mean"]["value"] is not None
    assert 65.0 <= metrics["voice.pitch_mean"]["value"] <= 500.0
    assert result["models"][0]["name"] == "emotion2vec_plus_base"
