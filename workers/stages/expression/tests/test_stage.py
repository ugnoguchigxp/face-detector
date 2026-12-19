from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import validation_errors
from fd_common.synthetic import default_scenario
from fd_common.testing import fixture_job, run_main, synthetic_job

from fd_expression.__main__ import main
from fd_expression.weights import ModelUnavailableError


def script(i: int) -> tuple[str, float]:
    # 5fps の i 番目。0〜3 秒 neutral、3〜6 秒 happy、6〜6.6 秒 surprise、以降 neutral。
    if 15 <= i < 30:
        return "happy", 0.8
    if 30 <= i < 33:
        return "surprise", 0.9
    return "neutral", 0.9


def run(job_dir: Path, loader) -> dict:
    return run_main("expression", lambda ctx: main(ctx, loader), job_dir)


def timeseries(job_dir: Path, result: dict, name: str) -> dict:
    artifact = next(item for item in result["artifacts"] if item["name"] == name)
    value = json.loads((job_dir / "stages" / "expression" / artifact["path"]).read_text(encoding="utf-8"))
    assert validation_errors("timeseries", value) == []
    return value


def test_stage_runs_on_the_synthetic_job_with_a_fake_model(tmp_path: Path, loader) -> None:
    job_dir = synthetic_job(tmp_path, video=True)
    result = run(job_dir, loader(script))
    assert result["status"] == "ok", result["message"]
    assert validation_errors("stage-result", result) == []

    episodes = [s for s in result["segments"] if s["kind"] == "expression.episode"]
    assert [e["label"] for e in episodes] == ["happy"]
    happy = episodes[0]
    assert happy["t0"] == pytest.approx(3.0, abs=0.5) and happy["t1"] == pytest.approx(6.0, abs=0.5)
    assert happy["confidence"] == pytest.approx(0.8, abs=0.05)  # 平滑化で縁が少し下がる
    assert happy["data"]["valence"] == pytest.approx(0.4, abs=0.03)
    assert "speaking" not in happy["data"]
    assert len(happy["data"]["topAus"]) == 3

    metrics = {m["key"]: m for m in result["metrics"]}
    assert metrics["expression.dominant"]["value"] == "neutral"
    distribution = metrics["expression.dominant"]["detail"]["distribution"]
    assert sum(distribution.values()) == pytest.approx(1.0)
    assert metrics["expression.dominant"]["confidence"] is None
    assert any("文化差" in note for note in metrics["expression.dominant"]["quality"]["notes"])
    assert metrics["expression.valence"]["value"] == pytest.approx(0.4 * 15 / 95, abs=0.03)
    for key in ("expression.valence", "expression.arousal", "expression.dominant"):
        assert metrics[key]["confidence"] is None
        assert 0.0 < metrics[key]["quality"]["usableRatio"] <= 1.0
    assert result["models"][0]["name"] == "enet_b0_8_va_mtl"

    au = timeseries(job_dir, result, "expression.au")
    assert {"AU01", "AU12", "AU25", "AU26", "AU45"} <= set(au["series"])
    assert au["t"][1] == pytest.approx(0.1)
    va = timeseries(job_dir, result, "expression.valence_arousal")
    assert set(va["series"]) == {"valence", "arousal"}
    assert va["series"]["valence"][-1] is None  # 顔の映っていない末尾は欠測


def test_crops_are_the_model_input_size(tmp_path: Path, loader) -> None:
    make = loader(script)
    run(synthetic_job(tmp_path, video=True), make)
    assert make(tmp_path).crop_shapes == {(32, 32, 3)}


def test_stage_runs_on_the_fixture_job(tmp_path: Path, loader) -> None:
    result = run(fixture_job(tmp_path), loader(lambda i: ("neutral", 0.9)))
    assert result["status"] == "ok", result["message"]
    assert [s for s in result["segments"] if s["kind"] == "expression.episode"] == []
    dominant = next(m for m in result["metrics"] if m["key"] == "expression.dominant")
    assert dominant["value"] == "neutral"


def test_time_share_is_not_classification_confidence(tmp_path: Path, loader) -> None:
    result = run(synthetic_job(tmp_path, video=True), loader(lambda _: ("surprise", 0.132)))
    dominant = next(m for m in result["metrics"] if m["key"] == "expression.dominant")
    assert dominant["detail"]["distribution"]["surprise"] == 1.0
    assert dominant["confidence"] is None


def test_speaking_lowers_confidence_and_is_flagged(tmp_path: Path, loader) -> None:
    scenario = default_scenario()
    t = scenario.t
    scenario.jaw_open = np.where((t >= 3) & (t < 6), 0.5 + 0.4 * np.sin(2 * np.pi * 3 * t), 0.0)
    job_dir = synthetic_job(tmp_path, scenario=scenario, video=True)
    result = run(job_dir, loader(script))
    assert result["status"] == "ok", result["message"]
    (happy,) = [s for s in result["segments"] if s["kind"] == "expression.episode"]
    assert happy["data"]["speaking"] is True
    assert happy["confidence"] == pytest.approx(0.8 * 0.7, abs=0.04)


def test_profile_frames_are_not_classified(tmp_path: Path, loader) -> None:
    scenario = default_scenario()
    scenario.yaw = np.where(scenario.t < 10, 45.0, 0.0)  # 最初の 10 秒は横顔
    job_dir = synthetic_job(tmp_path, scenario=scenario, video=True)
    make = loader(lambda i: ("neutral", 0.9))
    result = run(job_dir, make)
    assert result["status"] == "ok", result["message"]
    assert make(tmp_path).calls == 45  # 10〜19 秒の 5fps（9 秒分）だけ


def test_too_few_frames_is_skipped(tmp_path: Path, loader) -> None:
    scenario = default_scenario()
    scenario.present = scenario.t < 4.0
    result = run(synthetic_job(tmp_path, scenario=scenario, video=True), loader(script))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")
    assert result["metrics"] == [] and result["segments"] == []


def test_no_face_is_skipped(tmp_path: Path, loader) -> None:
    scenario = default_scenario()
    scenario.present = np.zeros_like(scenario.present)
    result = run(synthetic_job(tmp_path, scenario=scenario), loader(script))
    assert (result["status"], result["reason"]) == ("skipped", "no_face")


def test_unusable_model_output_is_skipped(tmp_path: Path, loader) -> None:
    def nothing(i: int) -> tuple[str, float]:
        return "neutral", float("nan")

    result = run(synthetic_job(tmp_path, video=True), loader(nothing))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_missing_weights_are_skipped_without_inventing_values(tmp_path: Path) -> None:
    def unavailable(models_dir: Path):
        raise ModelUnavailableError("offline")

    result = run(synthetic_job(tmp_path, video=True), unavailable)
    assert (result["status"], result["reason"]) == ("skipped", "model_unavailable")
    assert result["metrics"] == []


def test_without_the_expression_consent_nothing_runs(tmp_path: Path, loader) -> None:
    job_dir = synthetic_job(tmp_path, scopes=("vitals",), video=True)
    result = run(job_dir, loader(script))
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")
