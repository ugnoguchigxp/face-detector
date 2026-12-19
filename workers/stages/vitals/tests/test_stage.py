"""段階全体の試験（前処理の出力 + 動画から、result.json まで）。"""

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import validation_errors
from fd_common.testing import fixture_job, run_main, set_stage_result, synthetic_job
from support import scenario_of, write_noise_video

from fd_vitals.__main__ import _capture_index, main


def _metrics(result: dict) -> dict:
    return {metric["key"]: metric for metric in result["metrics"]}


def _timeseries(job_dir: Path, result: dict, name: str) -> dict:
    artifact = next(a for a in result["artifacts"] if a["name"] == name)
    return json.loads((job_dir / "stages" / "vitals" / artifact["path"]).read_text(encoding="utf-8"))


def test_fixture_video_gives_72bpm_and_15_breaths_per_minute(tmp_path: Path) -> None:
    job_dir = fixture_job(tmp_path)
    result = run_main("vitals", main, job_dir)
    assert (result["status"], result["reason"]) == ("ok", None)
    metrics = _metrics(result)
    heart = metrics["vitals.heart_rate"]
    assert heart["value"] == pytest.approx(72, abs=3) and heart["confidence"] >= 0.5
    assert heart["unit"] == "bpm" and heart["method"] == "pos+welch"
    assert heart["detail"]["windowsUsed"] == 10 and heart["detail"]["snrDb"] > 6
    assert heart["window"] == {"t0": 0.0, "t1": pytest.approx(18.97, abs=0.05)}
    resp = metrics["vitals.resp_rate"]
    assert resp["value"] == pytest.approx(15, abs=2) and resp["confidence"] >= 0.5
    assert resp["detail"]["sources"] == ["shoulders"]
    assert resp["unit"] == "breaths_per_min"


def test_fixture_blinks_and_perclos_match_the_script(tmp_path: Path) -> None:
    from fd_common.synthetic import default_scenario

    scenario = default_scenario()
    seen = scenario.present
    expected_perclos = float(((scenario.blink > 0.8) & seen).sum() / seen.sum())
    result = run_main("vitals", main, fixture_job(tmp_path))
    metrics = _metrics(result)
    blink, perclos = metrics["vitals.blink_rate"], metrics["vitals.perclos"]
    assert blink["detail"]["count"] == 5
    assert blink["value"] == pytest.approx(5 / (19.0 / 60.0))
    assert perclos["value"] == pytest.approx(expected_perclos)
    assert blink["confidence"] == pytest.approx(19.0 / 60.0)  # 顔が映っていた時間が短いので高くない
    assert blink["quality"]["usableRatio"] == 1.0


def test_hrv_is_null_and_marked_experimental_when_conditions_are_not_met(tmp_path: Path) -> None:
    result = run_main("vitals", main, fixture_job(tmp_path))
    hrv = _metrics(result)["vitals.hrv_rmssd"]
    assert hrv["value"] is None and hrv["unit"] == "ms"
    assert hrv["detail"]["experimental"] is True
    assert any("60" in note for note in hrv["quality"]["notes"])


def test_artifacts_follow_the_contract(tmp_path: Path) -> None:
    job_dir = fixture_job(tmp_path)
    result = run_main("vitals", main, job_dir)
    assert {a["name"] for a in result["artifacts"]} == {
        "vitals.pulse_wave",
        "vitals.heart_rate",
        "vitals.resp_wave",
        "vitals.roi_overlay",
    }
    for name, series in (
        ("vitals.pulse_wave", "pulse"),
        ("vitals.heart_rate", "bpm"),
        ("vitals.resp_wave", "resp"),
    ):
        document = _timeseries(job_dir, result, name)
        assert validation_errors("timeseries", document) == []
        t = np.array(document["t"])
        assert np.all(np.diff(t) > 0) and len(t) <= 20000
        if name != "vitals.heart_rate":
            assert (len(t) - 1) / (t[-1] - t[0]) <= 30.0 + 1e-6
        assert series in document["series"]
    pulse = _timeseries(job_dir, result, "vitals.pulse_wave")["series"]["pulse"]
    assert pulse[0] is not None and pulse[-1] is None  # 顔が映っていない最後の 1 秒は欠測
    overlay = job_dir / "stages" / "vitals" / "debug" / "roi.jpg"
    assert overlay.read_bytes()[:2] == b"\xff\xd8"
    bpm = _timeseries(job_dir, result, "vitals.heart_rate")["series"]["bpm"]
    assert all(value == pytest.approx(72, abs=3) for value in bpm if value is not None)


def test_noise_only_video_gives_no_heart_rate(tmp_path: Path) -> None:
    scenario = scenario_of(30.0)
    job_dir = synthetic_job(tmp_path, scenario=scenario)
    write_noise_video(tmp_path / "source.mp4", scenario)
    result = run_main("vitals", main, job_dir)
    assert result["status"] == "ok"
    heart = _metrics(result)["vitals.heart_rate"]
    assert heart["value"] is None and heart["confidence"] is None and heart["window"] is None
    assert heart["quality"]["notes"] and "推定しません" in heart["quality"]["notes"][0]
    assert _metrics(result)["vitals.hrv_rmssd"]["value"] is None


def test_ten_second_video_gives_neither_heart_rate_nor_respiration(tmp_path: Path) -> None:
    scenario = scenario_of(10.0)
    job_dir = synthetic_job(tmp_path, scenario=scenario, video=True)
    result = run_main("vitals", main, job_dir)
    metrics = _metrics(result)
    assert result["status"] == "ok"
    assert metrics["vitals.heart_rate"]["value"] is None
    assert metrics["vitals.resp_rate"]["value"] is None
    assert "短い" in metrics["vitals.heart_rate"]["quality"]["notes"][0]
    assert "短い" in metrics["vitals.resp_rate"]["quality"]["notes"][0]
    assert {a["name"] for a in result["artifacts"]} <= {
        "vitals.pulse_wave",
        "vitals.heart_rate",
        "vitals.roi_overlay",
    }
    assert "vitals.resp_wave" not in {a["name"] for a in result["artifacts"]}


def test_long_video_gives_an_experimental_rmssd(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scenario=scenario_of(70.0), video=True)
    result = run_main("vitals", main, job_dir)
    metrics = _metrics(result)
    assert metrics["vitals.heart_rate"]["value"] == pytest.approx(72, abs=2)
    hrv = metrics["vitals.hrv_rmssd"]
    assert hrv["value"] is not None and 0 <= hrv["value"] < 30  # 一定の周期の脈なので、変動はほぼ無い
    assert hrv["detail"] == {"beats": hrv["detail"]["beats"], "experimental": True}
    assert hrv["detail"]["beats"] > 80
    assert any("実験的" in note for note in hrv["quality"]["notes"])
    assert hrv["confidence"] == metrics["vitals.heart_rate"]["confidence"]


def test_no_face_in_the_whole_video_skips_the_stage(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scenario=scenario_of(20.0, present=False))
    result = run_main("vitals", main, job_dir)
    assert (result["status"], result["reason"]) == ("skipped", "no_face")


def test_low_frame_rate_lowers_the_blink_confidence_and_says_so(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scenario=scenario_of(20.0, fps=10.0), video=True)
    blink = _metrics(run_main("vitals", main, job_dir))["vitals.blink_rate"]
    assert any("フレームレート" in note for note in blink["quality"]["notes"])
    assert blink["confidence"] == pytest.approx(min(1.0, 20.0 / 60.0) / 2)


def test_blink_is_null_when_the_face_was_seen_for_less_than_ten_seconds(tmp_path: Path) -> None:
    scenario = scenario_of(20.0)
    scenario.present = np.arange(600) / 30.0 < 8.0
    job_dir = synthetic_job(tmp_path, scenario=scenario, video=True)
    metrics = _metrics(run_main("vitals", main, job_dir))
    for key in ("vitals.blink_rate", "vitals.perclos"):
        assert metrics[key]["value"] is None and metrics[key]["confidence"] is None
        assert metrics[key]["window"] is None
    assert "10 秒未満" in metrics["vitals.blink_rate"]["quality"]["notes"][0]


def test_stage_is_skipped_without_consent_or_prepare(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scopes=["speech"])
    assert run_main("vitals", main, job_dir)["reason"] == "scope_missing"
    job_dir = synthetic_job(tmp_path / "b")
    set_stage_result(job_dir, "prepare", None)
    assert run_main("vitals", main, job_dir)["reason"] == "dependency_failed"


def test_capture_frame_prefers_usable_frontal_frames() -> None:
    present = np.array([True, True, True, False])
    euler = np.array([[20.0, 0, 0], [3.0, 0, 0], [1.0, 0, 0], [np.nan] * 3])
    assert _capture_index(present, np.array([True, True, False, True]), euler) == 1
    assert (
        _capture_index(present, np.zeros(4, dtype=bool), euler) == 2
    )  # 使える区間が無ければ顔のあるフレーム


@pytest.mark.sample
def test_sample_job_runs_and_reports_values_or_reasons(tmp_path: Path, sample_job_dir: Path) -> None:
    job_dir = tmp_path / "job"
    shutil.copytree(sample_job_dir, job_dir)
    manifest = json.loads((job_dir / "manifest.json").read_text(encoding="utf-8"))
    video = Path(manifest["videoPath"])
    if not video.is_file():
        pytest.skip("manifest の動画がありません")
    manifest.update(jobDir=str(job_dir), dataDir=str(tmp_path), modelsDir=str(tmp_path / "models"))
    manifest["scopes"] = sorted({*manifest["scopes"], "vitals"})
    (job_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    shutil.rmtree(job_dir / "stages" / "vitals", ignore_errors=True)
    result = run_main("vitals", main, job_dir)
    assert result["status"] == "ok"
    for metric in result["metrics"]:
        print(metric["key"], metric["value"], metric["confidence"], metric["quality"]["notes"])
        assert metric["value"] is not None or metric["quality"]["notes"]
