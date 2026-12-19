"""段階としての通し試験（モデルは偽物）。"""

from __future__ import annotations

import itertools
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from conftest import FakeVlm, no_lock
from fd_common.contract import validation_errors
from fd_common.prepare import subject_image
from fd_common.testing import fixture_job, run_main, set_stage_result, synthetic_job
from PIL import Image

from fd_report.__main__ import DISCLAIMER, build_main
from fd_report.guard import forbidden_words_in
from fd_report.rules import RULES

SCENE = {"lighting": "even", "camera": "front"}
OBSERVED_SCENE = {
    "clothing": "顔枠外を除外したため判定できません。",
    "environment": "顔枠外を除外したため判定できません。",
    "lighting": "顔全体に光が当たっています。",
    "camera": "顔が正面を向いています。",
}
OPTIONAL = ("speech", "vitals", "appearance", "expression", "voice", "lipsync")


def _run(job: Path, vlm: FakeVlm | None, *, fail_to_load: bool = False) -> dict[str, Any]:
    def factory(_models_dir: Path) -> FakeVlm:
        if vlm is None or fail_to_load:
            raise RuntimeError("model is not available")
        return vlm

    return run_main("report", build_main(factory, no_lock), job)


def _report(job: Path) -> dict[str, Any]:
    return json.loads((job / "stages" / "report" / "report.json").read_text(encoding="utf-8"))


def _add_keyframes(job: Path, count: int = 4) -> None:
    directory = job / "stages" / "prepare" / "keyframes"
    directory.mkdir(exist_ok=True)
    frame = np.full((64, 64, 3), 150, dtype=np.uint8)
    masked = subject_image(frame, np.array([0.25, 0.25, 0.75, 0.75]))
    for index in range(count):
        Image.fromarray(masked).save(directory / f"kf_{index:02d}.jpg")


def test_fixture_job_produces_the_expected_findings_and_validates(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    vlm = FakeVlm("[0]")
    result = _run(job, vlm)
    assert (result["status"], result["reason"]) == ("ok", None)
    report = _report(job)
    assert validation_errors("report", report) == []
    ids = [finding["id"] for finding in report["findings"]]
    # EXPECTED.md: 心拍 72 bpm（安静時の範囲）。見本では発話のほぼ全体で口が動いているので、発話者の所見は出ない。
    assert ids == ["heart_rate_reference"]
    assert "中にあります" in report["findings"][0]["statement"]
    assert report["narrative"] == report["findings"][0]["statement"]
    assert report["scene"] is None
    assert report["disclaimer"] == DISCLAIMER
    assert [metric["value"] for metric in result["metrics"]] == [1.0]
    assert [artifact["name"] for artifact in result["artifacts"]] == ["report.report"]
    assert result["models"][0]["name"] == "fake-vlm"
    # 画像は渡さない（appearance の同意があっても、代表フレームが無ければ場面の記述は行わない）
    assert [images for _, images, _ in vlm.calls] == [[]]


def test_scene_is_described_from_at_most_three_keyframes(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    _add_keyframes(job, 5)
    vlm = FakeVlm(json.dumps(SCENE, ensure_ascii=False), "[0]")
    _run(job, vlm)
    report = _report(job)
    assert report["scene"] == OBSERVED_SCENE
    assert report["narrative"] == report["findings"][0]["statement"]
    scene_call, narrative_call = vlm.calls
    assert len(scene_call[1]) == 3
    for image_path in scene_call[1]:
        with Image.open(image_path) as image:
            assert image.getpixel((0, 0)) == (0, 0, 0)
            assert image.getpixel((32, 32)) == (150, 150, 150)
    assert narrative_call[1] == []


def test_without_appearance_scope_the_model_is_not_asked_for_a_scene(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    _add_keyframes(job)
    manifest = json.loads((job / "manifest.json").read_text(encoding="utf-8"))
    manifest["scopes"] = [scope for scope in manifest["scopes"] if scope != "appearance"]
    (job / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    vlm = FakeVlm("[0]")
    _run(job, vlm)
    assert _report(job)["scene"] is None
    assert all(images == [] for _, images, _ in vlm.calls)  # 画像つきの呼び出しは 0 回


def test_model_is_never_loaded_when_there_is_nothing_to_describe(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, scopes=("expression",))
    loaded: list[Path] = []

    def factory(models_dir: Path) -> FakeVlm:
        loaded.append(models_dir)
        return FakeVlm("x")

    result = run_main("report", build_main(factory, no_lock), job)
    assert loaded == []
    assert result["status"] == "ok"
    assert result["models"] == []
    report = _report(job)
    assert (report["findings"], report["scene"], report["narrative"]) == ([], None, None)
    assert result["metrics"][0]["value"] == 0.0
    assert result["metrics"][0]["quality"]["notes"]


def test_model_that_cannot_load_still_gives_findings(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    _add_keyframes(job)
    result = _run(job, None)
    assert result["status"] == "ok"
    report = _report(job)
    assert len(report["findings"]) == 1
    assert (report["scene"], report["narrative"]) == (None, None)
    assert result["models"] == []


@pytest.mark.parametrize("failing", ["scene", "narrative", "both"])
def test_model_exception_during_inference_still_gives_findings(tmp_path: Path, failing: str) -> None:
    job = fixture_job(tmp_path)
    _add_keyframes(job)
    error = RuntimeError("out of memory")
    replies: dict[str, list[str | Exception]] = {
        "scene": [error, "[0]"],
        "narrative": [json.dumps(SCENE, ensure_ascii=False), error],
        "both": [error, error],
    }
    vlm = FakeVlm(*replies[failing])
    result = _run(job, vlm)
    assert result["status"] == "ok"
    report = _report(job)
    assert [finding["id"] for finding in report["findings"]] == ["heart_rate_reference"]
    assert (report["scene"] is None) == (failing in ("scene", "both"))
    assert (report["narrative"] is None) == (failing in ("narrative", "both"))


def test_model_output_that_fails_the_guard_is_not_adopted(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    _run(job, FakeVlm("心拍は 99 回/分で、異常です。"))
    report = _report(job)
    assert report["narrative"] is None
    assert len(report["findings"]) == 1


def test_every_combination_of_missing_stages_still_gives_a_valid_report(tmp_path: Path) -> None:
    template = fixture_job(tmp_path / "template")
    for size in range(len(OPTIONAL) + 1):
        for missing in itertools.combinations(OPTIONAL, size):
            job = tmp_path / "-".join(missing or ("none",))
            job.mkdir()
            copy = fixture_job(job)
            for stage in missing:
                set_stage_result(copy, stage, None)
            result = _run(copy, FakeVlm("[0]"))
            assert result["status"] == "ok", missing
            assert validation_errors("report", _report(copy)) == []
    assert template.exists()


@pytest.mark.parametrize("confidence", [None, 0.39, 0.4, 0.7])
def test_report_keeps_unverified_speech_out_of_narrative(tmp_path: Path, confidence: float | None) -> None:
    job = fixture_job(tmp_path)
    set_stage_result(job, "vitals", {"stage": "vitals", "status": "failed", "reason": "invalid_result"})
    for other in ("appearance", "expression", "lipsync"):
        set_stage_result(job, other, None)
    for name, key, value in (("speech", "speech.speech_ratio", 0.175), ("voice", "voice.pitch_mean", 152.4)):
        set_stage_result(
            job,
            name,
            {
                "stage": name,
                "status": "ok",
                "metrics": [{"key": key, "value": value, "confidence": confidence}],
            },
        )
    allowed = confidence is not None and confidence >= 0.4
    vlm = FakeVlm("[0,1]")
    assert _run(job, vlm)["status"] == "ok"
    report = _report(job)
    assert report["findings"] == []
    expected_speech = "動画全体に占める検出発話の割合は 17.5% でした。"
    expected_pitch = "声の高さの中央値は 152.4 Hz でした。"
    if allowed:
        prompt, frames, _ = vlm.calls[0]
        assert not frames
        assert "心拍" not in prompt and "呼吸数" not in prompt
        assert f"0. {expected_speech}\n1. {expected_pitch}" in prompt
        assert report["narrative"] == expected_speech + expected_pitch
    else:
        assert not vlm.calls
        assert report["narrative"] is None


def test_low_overlap_never_becomes_a_speaker_finding(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path)
    set_stage_result(
        job,
        "lipsync",
        {
            "stage": "lipsync",
            "status": "ok",
            "metrics": [{"key": "lipsync.subject_speaking_ratio", "value": 0.1, "confidence": 0.99}],
        },
    )
    vlm = FakeVlm("[0]")
    _run(job, vlm)
    assert _report(job)["findings"] == []
    assert vlm.calls == []


def test_report_without_any_other_result_has_no_findings(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path)
    result = _run(job, FakeVlm("x"))
    assert result["status"] == "ok"
    report = _report(job)
    assert report["findings"] == []
    assert validation_errors("report", report) == []
    assert result["metrics"][0]["key"] == "report.finding_count"


def test_ethnicity_estimate_never_appears_anywhere(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    marker = "zz-ethnicity-marker"
    set_stage_result(
        job,
        "ethnicity",
        {
            "schemaVersion": 1,
            "stage": "ethnicity",
            "status": "ok",
            "reason": None,
            "message": None,
            "metrics": [
                {
                    "key": "ethnicity.estimate",
                    "value": marker,
                    "unit": "category",
                    "confidence": 0.99,
                    "window": None,
                    "method": "x",
                    "quality": {"usableRatio": None, "notes": [marker]},
                    "detail": {"probabilities": {marker: 0.99}, "caveat": marker},
                }
            ],
            "segments": [
                {
                    "kind": "expression.episode",
                    "t0": 0,
                    "t1": 10,
                    "label": marker,
                    "confidence": 0.9,
                    "data": {},
                }
            ],
            "artifacts": [],
        },
    )
    vlm = FakeVlm("[0]")
    result = _run(job, vlm)
    everything = json.dumps([result, _report(job), vlm.calls], ensure_ascii=False)
    assert marker not in everything
    assert "ethnicity" not in json.dumps(_report(job))


def test_wording_of_every_rule_has_no_forbidden_word(tmp_path: Path) -> None:
    """全規則が発火する入力で、所見の文面（題・文・根拠）を機械的に検査する。"""
    from conftest import collected, metric, segment, series

    from fd_report.collect import Collected

    c = collected(
        metric("vitals.heart_rate", 72.0, 0.9),
        metric("vitals.perclos", 0.3, 0.9),
        metric("vitals.blink_rate", 40.0, 0.9),
        metric("voice.pitch_mean", 150.0, 0.9),
        metric("appearance.dark_circle", 8.0, 0.9),
        metric("lipsync.av_offset", -300.0, 0.9),
        metric("lipsync.sync_confidence", 0.9, 0.9),
        segments=[
            segment("expression.episode", 0.0, 20.0, "happy", 0.9),
            segment("voice.emotion", 2.0, 8.0, "sad", 0.9),
        ],
        heart_rate=series([0.0, 5.0, 10.0, 15.0, 20.0], bpm=[70, 70, 70, 85, 85]),
        au=series([float(i) for i in range(21)], AU04=[0.8] * 21),
        pitch=series([float(i) for i in range(21)], f0Hz=[100.0] * 14 + [200.0] * 7),
        blink_times=[14.0, 15.0, 16.0, 17.0],
        duration_sec=30.0,
        present_sec=20.0,
        unusable_sec=10.0,
        quality_total_sec=20.0,
        unusable_reasons={"no_face": 5, "too_dark": 3},
    )
    assert isinstance(c, Collected)
    findings = [(rule_id, rule(c)) for rule_id, rule in RULES]
    assert [rule_id for rule_id, finding in findings if finding is None] == []  # 全規則が発火している
    for rule_id, finding in findings:
        assert finding is not None
        assert finding.id == rule_id
        assert finding.evidence
        assert 0.0 <= finding.confidence <= 1.0
        texts = [finding.title, finding.statement, *[item.text for item in finding.evidence]]
        for text in texts:
            assert forbidden_words_in(text) == [], (rule_id, text)
        assert any(
            word in finding.statement
            for word in (
                "見られます",
                "映っています",
                "あります",
                "ようです",
                "かもしれません",
                "ように見えます",
            )
        ), rule_id
    # 固定文は「診断ではない」と打ち消す文なので、禁止語の検査の対象外。
    assert (
        DISCLAIMER == "この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。"
    )


def test_default_main_is_wired_to_the_real_model_loader() -> None:
    from fd_report import __main__ as entry
    from fd_report.vlm_api import load_vlm

    assert callable(entry.main)
    assert entry.load_vlm is load_vlm
