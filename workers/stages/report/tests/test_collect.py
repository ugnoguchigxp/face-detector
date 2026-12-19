"""他の段階の結果の読み込み。何が欠けても落ちない。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from fd_common import StageContext
from fd_common.stage import load_manifest
from fd_common.testing import fixture_job, set_stage_result, synthetic_job

from fd_report import collect as collect_module
from fd_report.collect import (
    READ_STAGES,
    Metric,
    collect,
    detect_blinks,
    parse_metrics,
    parse_segments,
    parse_series,
)


def _ctx(job_dir: Path) -> StageContext:
    return StageContext("report", load_manifest(job_dir))


def test_collects_everything_from_the_fixture_job(tmp_path: Path) -> None:
    c = collect(_ctx(fixture_job(tmp_path)))
    assert c.metric("vitals.heart_rate") is not None
    assert c.metric("vitals.heart_rate").number == 72.0  # type: ignore[union-attr]
    assert c.metric("expression.dominant").value == "neutral"  # type: ignore[union-attr]
    assert c.metric("vitals.hrv_rmssd").number is None  # type: ignore[union-attr]
    assert c.heart_rate is not None
    assert c.heart_rate.values["bpm"] == [72.0, 72.0, 72.0]
    assert c.au is not None
    assert c.pitch is not None
    assert {segment.kind for segment in c.segments} >= {
        "expression.episode",
        "voice.emotion",
        "speech.utterance",
    }
    assert c.duration_sec == pytest.approx(20.0)
    assert c.present_sec == pytest.approx(19.0, abs=0.5)
    assert c.unusable_sec == 1.0
    assert c.quality_total_sec == 20.0
    assert c.unusable_reasons == {"no_face": 1}
    assert c.blink_times == pytest.approx([2.0, 5.0, 9.5, 15.0, 18.0], abs=0.2)
    assert c.keyframes == []
    assert "appearance" in c.scopes


def test_never_reads_ethnicity_or_faceparts() -> None:
    assert "ethnicity" not in READ_STAGES
    assert "faceparts" not in READ_STAGES


def test_ethnicity_result_is_ignored(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    set_stage_result(
        job,
        "ethnicity",
        {
            "stage": "ethnicity",
            "status": "ok",
            "metrics": [{"key": "ethnicity.estimate", "value": "zz-marker", "confidence": 0.9}],
            "segments": [],
            "artifacts": [],
        },
    )
    c = collect(_ctx(job))
    assert "ethnicity.estimate" not in c.metrics


def test_collects_keyframes_in_order(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    keyframes = job / "stages" / "prepare" / "keyframes"
    keyframes.mkdir()
    for name in ("kf_01.jpg", "kf_00.jpg", "other.jpg"):
        (keyframes / name).write_bytes(b"x")
    assert [path.name for path in collect(_ctx(job)).keyframes] == ["kf_00.jpg", "kf_01.jpg"]


def test_missing_stages_give_empty_collection(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    for stage in READ_STAGES:
        set_stage_result(job, stage, None)
    c = collect(_ctx(job))
    assert c.metrics == {}
    assert c.segments == []
    assert c.heart_rate is None
    assert c.au is None
    assert c.pitch is None
    assert c.blink_times == []


def test_prepare_only_job(tmp_path: Path) -> None:
    c = collect(_ctx(synthetic_job(tmp_path)))
    assert c.metrics == {}
    assert c.duration_sec == pytest.approx(20.0)
    assert c.unusable_sec is not None


def test_failed_stage_is_not_used(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    result = json.loads((job / "stages" / "vitals" / "result.json").read_text(encoding="utf-8"))
    set_stage_result(job, "vitals", {**result, "status": "failed"})
    assert collect(_ctx(job)).metric("vitals.heart_rate") is None


def test_unreadable_series_artifacts_are_ignored(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    (job / "stages" / "vitals" / "heart_rate.json").write_text("{broken", encoding="utf-8")
    (job / "stages" / "voice" / "pitch.json").unlink()
    expression = json.loads((job / "stages" / "expression" / "result.json").read_text(encoding="utf-8"))
    for artifact in expression["artifacts"]:
        if artifact["name"] == "expression.au":
            artifact["path"] = "../vitals/heart_rate.json"
    set_stage_result(job, "expression", expression)
    c = collect(_ctx(job))
    assert c.heart_rate is None
    assert c.pitch is None
    assert c.au is None


def test_series_artifact_must_be_declared_as_timeseries(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    result = json.loads((job / "stages" / "vitals" / "result.json").read_text(encoding="utf-8"))
    for artifact in result["artifacts"]:
        if artifact["name"] == "vitals.heart_rate":
            artifact["kind"] = "json"
    set_stage_result(job, "vitals", result)
    assert collect(_ctx(job)).heart_rate is None
    result["artifacts"].insert(0, "not a dict")
    set_stage_result(job, "vitals", result)
    assert collect(_ctx(job)).heart_rate is None


def test_broken_prepare_files_do_not_stop_collection(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    job = fixture_job(tmp_path)
    (job / "stages" / "prepare" / "facetrack.npz").write_bytes(b"garbage")
    (job / "stages" / "prepare" / "meta.json").write_text("[]", encoding="utf-8")
    (job / "stages" / "prepare" / "quality.json").write_text(
        '{"segments": [1, {"t0": 0, "t1": 0}]}', encoding="utf-8"
    )
    c = collect(_ctx(job))
    assert c.blink_times == []
    assert c.duration_sec is None
    assert c.unusable_sec is None
    assert c.metric("vitals.heart_rate") is not None

    def boom(*_args: object) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(collect_module, "_read_prepare", boom)
    assert collect(_ctx(job)).metric("vitals.heart_rate") is not None


def test_parse_metrics_is_defensive() -> None:
    parsed = parse_metrics(
        {
            "metrics": [
                "x",
                {"value": 1},
                {"key": "a", "value": True, "confidence": 0.5},
                {
                    "key": "b",
                    "value": float("nan"),
                    "confidence": "high",
                    "window": {"t0": 1, "t1": 2},
                    "detail": 3,
                },
                {"key": "c", "value": "ja", "window": {"t0": "x", "t1": 2}},
                {"key": "d", "value": 4, "window": {"t0": 1.0, "t1": 2.0}, "detail": {"k": 1}},
            ]
        }
    )
    assert set(parsed) == {"a", "b", "c", "d"}
    assert parsed["a"].number is None
    assert parsed["b"].number is None
    assert parsed["b"].confidence is None
    assert parsed["b"].window == (1.0, 2.0)
    assert parsed["c"].value == "ja"
    assert parsed["c"].window is None
    assert parsed["d"] == Metric("d", 4.0, None, (1.0, 2.0), {"k": 1})
    assert parse_metrics({}) == {}


def test_parse_segments_is_defensive() -> None:
    parsed = parse_segments(
        {
            "segments": [
                1,
                {"kind": "x", "t0": "a", "t1": 1},
                {"kind": 3, "t0": 0, "t1": 1},
                {"kind": "k", "t0": 0, "t1": 1, "label": "l", "confidence": 0.5, "data": []},
            ]
        }
    )
    assert len(parsed) == 1
    assert parsed[0].data == {}
    assert parse_segments({}) == []


def test_parse_series_rejects_wrong_shapes() -> None:
    assert parse_series(None) is None
    assert parse_series({"t": 1, "series": {}}) is None
    assert parse_series({"t": [0, "x"], "series": {}}) is None
    assert parse_series({"t": [0, 1], "series": {"a": [1]}}) is None
    assert parse_series({"t": [0, 1], "series": {"a": 1}}) is None
    parsed = parse_series({"t": [0, 1], "series": {"a": [1, None]}})
    assert parsed is not None
    assert parsed.values == {"a": [1.0, None]}


def test_detect_blinks() -> None:
    t = np.arange(0.0, 3.0, 0.1)
    closure = np.zeros_like(t)
    closure[5:8] = [0.6, 0.9, 0.7]  # 0.5 秒の山。最大は 0.6 秒
    closure[20:23] = [0.55, 0.8, 0.1]
    assert detect_blinks(t, closure) == pytest.approx([0.6, 2.1])
    # 閉じている途中で顔が見えなくなったら、瞬目として数えない
    closure[20:23] = [0.55, 0.8, np.nan]
    assert detect_blinks(t, closure) == pytest.approx([0.6])
    # 閉じたまま終わる
    closure = np.zeros_like(t)
    closure[-2:] = [0.7, 0.9]
    assert detect_blinks(t, closure) == pytest.approx([t[-1]])
    # 閾値に届かない
    assert detect_blinks(t, np.full_like(t, 0.4)) == []
