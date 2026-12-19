import json
import signal
from pathlib import Path

import numpy as np
import pytest

from fd_common import StageContext, StageSkip, run_stage
from fd_common.contract import contract, stage_definition, validation_errors
from fd_common.stage import _terminate, clean, load_manifest
from fd_common.testing import plan_stages, run_main, set_stage_result, synthetic_job


def read_result(job_dir: Path, stage: str) -> dict:
    return json.loads((job_dir / "stages" / stage / "result.json").read_text(encoding="utf-8"))


def test_ok_result_records_everything(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def main(ctx: StageContext) -> None:
        prep = ctx.prepare()
        assert ctx.prepare() is prep
        assert ctx.has_scope("vitals")
        assert ctx.models_dir == tmp_path / "models" / "vitals"
        ctx.progress(0.5, "推定中")
        ctx.metric(
            "vitals.heart_rate",
            np.float32(72.5),
            unit="bpm",
            confidence=0.8,
            window=(0.0, 20.0),
            method="pos+welch",
            usable_ratio=0.95,
            notes=[],
            detail={"snrDb": np.float64(6.2), "windowsUsed": np.int64(3), "bad": float("nan")},
        )
        ctx.metric("vitals.hrv_rmssd", None, unit="ms", method="peaks", notes=["区間が短すぎます"])
        ctx.write_timeseries(
            "vitals.pulse_wave",
            unit="a.u.",
            t=prep.t[:3],
            series={"pulse": [0.1, float("nan"), 0.3]},
            description="脈波",
        )
        (ctx.stage_dir / "debug").mkdir()
        (ctx.stage_dir / "debug" / "roi.jpg").write_bytes(b"jpeg")
        ctx.artifact("image", "vitals.roi_overlay", "debug/roi.jpg", "image/jpeg", "使った領域")
        ctx.model("pos", "1", license="MIT", source="https://example.com")
        ctx.model("pos", "1", license="MIT", source="https://example.com")

    result = run_main("vitals", main, job_dir)
    assert result == read_result(job_dir, "vitals")
    assert validation_errors("stage-result", result) == []
    assert result["status"] == "ok" and result["reason"] is None
    heart, hrv = result["metrics"]
    assert heart["value"] == 72.5
    assert heart["window"] == {"t0": 0.0, "t1": 20.0}
    assert heart["detail"] == {"snrDb": 6.2, "windowsUsed": 3, "bad": None}
    assert hrv["value"] is None and hrv["quality"]["notes"] == ["区間が短すぎます"]
    assert [artifact["path"] for artifact in result["artifacts"]] == ["pulse_wave.json", "debug/roi.jpg"]
    series = json.loads((job_dir / "stages" / "vitals" / "pulse_wave.json").read_text(encoding="utf-8"))
    assert series["series"]["pulse"] == [0.1, None, 0.3]
    assert validation_errors("timeseries", series) == []
    assert len(result["models"]) == 1


def test_segments_and_files(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def main(ctx: StageContext) -> None:
        ctx.segment(
            "speech.utterance", 1.0, 2.5, "こんにちは", confidence=0.9, data={"language": "ja", "words": 1}
        )
        with pytest.raises(ValueError, match="before it starts"):
            ctx.segment("speech.utterance", 3.0, 2.0, "x")
        with pytest.raises(ValueError, match="does not belong"):
            ctx.segment("lipsync.speaking", 0.0, 1.0, "speaking")

    result = run_main("speech", main, job_dir)
    assert result["segments"] == [
        {
            "kind": "speech.utterance",
            "t0": 1.0,
            "t1": 2.5,
            "label": "こんにちは",
            "confidence": 0.9,
            "data": {"language": "ja", "words": 1},
        }
    ]

    def faceparts(ctx: StageContext) -> None:
        ctx.write_text("text", "faceparts.brief", "modeling-brief.md", "# 計測", "text/markdown", "説明書")
        with pytest.raises(ValueError, match="violates the faceparts contract"):
            ctx.write_json(
                "json", "faceparts.spec", "spec.json", {"version": 1}, "計測結果", schema="faceparts"
            )
        ctx.write_json("json", "faceparts.spec", "spec.json", {"version": 1}, "計測結果")

    result = run_main("faceparts", faceparts, job_dir)
    assert [artifact["name"] for artifact in result["artifacts"]] == ["faceparts.brief", "faceparts.spec"]
    assert (job_dir / "stages" / "faceparts" / "modeling-brief.md").read_text(encoding="utf-8") == "# 計測"


def test_registration_rejects_what_the_contract_does_not_allow(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def main(ctx: StageContext) -> None:
        with pytest.raises(ValueError, match="not registered"):
            ctx.metric("vitals.blood_pressure", 120, unit="bpm", method="x")
        with pytest.raises(ValueError, match="does not belong"):
            ctx.metric("speech.word_count", 3, unit="count", method="x")
        for bad_unit in ("beats", "ms"):
            with pytest.raises(ValueError, match="is not allowed for"):
                ctx.metric("vitals.heart_rate", 72, unit=bad_unit, method="x")
        with pytest.raises(ValueError, match="finite number"):
            ctx.metric("vitals.heart_rate", float("nan"), unit="bpm", method="x")
        with pytest.raises(ValueError, match="finite number"):
            ctx.metric("vitals.heart_rate", True, unit="bpm", method="x")
        with pytest.raises(ValueError, match="within 0\\.\\.1"):
            ctx.metric("vitals.heart_rate", 72, unit="bpm", method="x", confidence=1.2)
        ctx.metric("vitals.heart_rate", 72, unit="bpm", method="x")
        with pytest.raises(ValueError, match="already registered"):
            ctx.metric("vitals.heart_rate", 73, unit="bpm", method="x")
        for bad_kind in ("video", "json"):
            with pytest.raises(ValueError, match="must be of kind image"):
                ctx.artifact(bad_kind, "vitals.roi_overlay", "a.jpg", "image/jpeg", "x")
        with pytest.raises(FileNotFoundError):
            ctx.artifact("image", "vitals.roi_overlay", "missing.jpg", "image/jpeg", "x")
        for bad in ("../escape.jpg", "/tmp/a.jpg", "a\\b.jpg", "", "a//b.jpg", "./a.jpg", "a/./b.jpg"):
            with pytest.raises(ValueError, match="inside the stage directory"):
                ctx.artifact("image", "vitals.roi_overlay", bad, "image/jpeg", "x")
        (ctx.stage_dir / "a.jpg").write_bytes(b"x")
        ctx.artifact("image", "vitals.roi_overlay", "a.jpg", "image/jpeg", "x")
        with pytest.raises(ValueError, match="already registered"):
            ctx.artifact("image", "vitals.roi_overlay", "a.jpg", "image/jpeg", "x")
        with pytest.raises(ValueError, match="same length"):
            ctx.write_timeseries(
                "vitals.resp_wave", unit="a.u.", t=[0, 1], series={"resp": [1]}, description="x"
            )
        with pytest.raises(ValueError, match="finite numbers"):
            ctx.write_timeseries(
                "vitals.resp_wave", unit="a.u.", t=[0, float("nan")], series={"resp": [1, 2]}, description="x"
            )
        with pytest.raises(ValueError, match="unknown stage"):
            ctx.dep_dir("avatar")

    assert run_main("vitals", main, job_dir)["status"] == "ok"


def test_skip_and_crash(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def skip(_ctx: StageContext) -> None:
        raise StageSkip("no_audio", "音声がありません")

    result = run_main("speech", skip, job_dir)
    assert (result["status"], result["reason"], result["message"]) == (
        "skipped",
        "no_audio",
        "音声がありません",
    )

    def crash(_ctx: StageContext) -> None:
        raise RuntimeError("boom")

    result = run_main("speech", crash, job_dir)
    assert (result["status"], result["reason"]) == ("failed", "crashed")
    assert result["message"] == "RuntimeError: boom"

    with pytest.raises(ValueError, match="unknown reason code"):
        StageSkip("because", "x")


def test_scope_and_dependency_checks_run_before_main(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scopes=["vitals"])
    called = []

    def main(_ctx: StageContext) -> None:
        called.append(True)

    result = run_main("ethnicity", main, job_dir)
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")
    assert "appearance" in result["message"] and "ethnicity" in result["message"]

    prepare = read_result(job_dir, "prepare")
    set_stage_result(
        job_dir, "prepare", {**prepare, "status": "skipped", "reason": "no_face", "message": "x"}
    )
    result = run_main("vitals", main, job_dir)
    assert (result["status"], result["reason"]) == ("skipped", "dependency_failed")
    assert "前処理" in result["message"]

    set_stage_result(job_dir, "prepare", None)
    assert run_main("vitals", main, job_dir)["reason"] == "dependency_failed"
    (job_dir / "stages" / "prepare" / "result.json").write_text("{broken", encoding="utf-8")
    assert run_main("vitals", main, job_dir)["reason"] == "dependency_failed"
    assert called == []

    with pytest.raises(ValueError, match="unknown stage"):
        run_main("avatar", main, job_dir)


def test_optional_inputs_are_none_when_missing(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)
    seen = {}

    def main(ctx: StageContext) -> None:
        seen["speech"] = ctx.dep_result("speech")
        seen["prepare"] = ctx.dep_result("prepare")

    assert run_main("voice", main, job_dir)["status"] == "ok"
    assert seen["speech"] is None
    assert seen["prepare"]["status"] == "ok"


def test_invalid_results_are_replaced(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def main(ctx: StageContext) -> None:
        ctx.metrics.append({"key": "vitals.heart_rate"})

    result = run_main("vitals", main, job_dir)
    assert (result["status"], result["reason"]) == ("failed", "invalid_result")
    assert result["metrics"] == []
    assert validation_errors("stage-result", result) == []


def test_values_that_cannot_be_written_as_json_fail_the_stage(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)

    def main(ctx: StageContext) -> None:
        ctx.metric("vitals.heart_rate", 72, unit="bpm", method="x", detail={"raw": {1, 2}})

    result = run_main("vitals", main, job_dir)
    assert (result["status"], result["reason"]) == ("failed", "invalid_result")
    assert "not JSON serializable" in result["message"]
    assert json.loads((job_dir / "stages" / "vitals" / "result.json").read_text())["metrics"] == []


def test_the_job_directory_is_the_one_given_at_start(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path)
    moved = tmp_path / "moved"
    job_dir.rename(moved)
    result = run_main("vitals", lambda ctx: None, moved)
    assert result["status"] == "ok"
    assert (moved / "stages" / "vitals" / "result.json").is_file()


def test_run_stage_parses_arguments_and_prints_progress(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    job_dir = synthetic_job(tmp_path)
    previous = signal.getsignal(signal.SIGTERM)
    try:
        run_stage("vitals", lambda ctx: ctx.progress(1.7, "x"), ["--job-dir", str(job_dir)])
        assert signal.getsignal(signal.SIGTERM) is _terminate
    finally:
        signal.signal(signal.SIGTERM, previous)
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert lines[0] == {"progress": 0.0, "note": "開始"}
    assert lines[1] == {"progress": 1.0, "note": "x"}
    assert lines[-1] == {"progress": 1.0, "note": "終了"}
    assert read_result(job_dir, "vitals")["status"] == "ok"
    with pytest.raises(SystemExit) as exit_info:
        _terminate(signal.SIGTERM, None)
    assert exit_info.value.code == 143


def test_manifest_must_follow_the_contract(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, language="ja")
    manifest = load_manifest(job_dir)
    assert manifest.language == "ja" and manifest.job_dir == job_dir
    (job_dir / "manifest.json").write_text(json.dumps({"version": 1}), encoding="utf-8")
    with pytest.raises(ValueError, match="manifest\\.json violates"):
        load_manifest(job_dir)


def test_clean_converts_numpy_and_paths() -> None:
    value = clean({"a": np.arange(2), "b": (np.float32(1.5), float("inf")), "c": Path("/x"), 1: "one"})
    assert value == {"a": [0, 1], "b": [1.5, None], "c": "/x", "1": "one"}


def test_plan_matches_the_contract() -> None:
    assert plan_stages([]) == []
    assert plan_stages(["external_api"]) == []
    assert plan_stages(["vitals"]) == ["prepare", "vitals", "report"]
    assert "ethnicity" not in plan_stages(["appearance"])
    assert (
        plan_stages(["vitals", "appearance", "ethnicity", "expression", "speech", "faceparts"])
        == contract()["stages"]
    )
    assert stage_definition("voice")["requires"] == ["speech", "expression"]
