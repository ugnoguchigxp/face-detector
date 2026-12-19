import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.synthetic import default_scenario, write_pulse_video
from fd_common.testing import fixture_job, run_main, set_stage_result, synthetic_job
from helpers import scenario_of

from fd_faceparts.__main__ import main
from fd_faceparts.brief import HEADINGS

EXPECTED = json.loads((repo_root() / "fixtures" / "job-synthetic" / "expected.json").read_text("utf-8"))


def lookup(tree: dict[str, Any], dotted: str) -> Any:
    for part in dotted.split("."):
        tree = tree[part]
    return tree


def read_spec(job: Path) -> dict[str, Any]:
    return json.loads((job / "stages" / "faceparts" / "spec.json").read_text("utf-8"))


@pytest.fixture(scope="module")
def fixture_run(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict[str, Any]]:
    job = fixture_job(tmp_path_factory.mktemp("fixture"))
    return job, run_main("faceparts", main, job)


def test_stage_reproduces_the_expected_measurements(fixture_run) -> None:
    job, result = fixture_run
    assert (result["status"], result["reason"]) == ("ok", None)
    spec = read_spec(job)
    for name, expected in EXPECTED["measurements"].items():
        measure = lookup(spec, name)
        if measure["unit"] == "deg":
            tolerance = 1.5
        elif measure["unit"] == "ratio":
            tolerance = 0.02
        else:
            tolerance = abs(expected) * 0.03 + 1e-6
        assert measure["value"] == pytest.approx(expected, abs=tolerance), name
    for name, expected in EXPECTED["keypoints"].items():
        assert np.abs(np.array(spec["keypoints"][name]) - np.array(expected)).max() < 1.5, name
    assert spec["scale"]["mmPerPixel"] == pytest.approx(0.5, rel=0.01)
    assert spec["face"]["shape"] == "oval"


def test_result_and_spec_follow_the_contract(fixture_run) -> None:
    job, result = fixture_run
    assert validation_errors("faceparts", read_spec(job)) == []
    assert validation_errors("stage-result", result) == []
    names = {artifact["name"] for artifact in result["artifacts"]}
    assert names == {
        "faceparts.spec",
        "faceparts.brief",
        "faceparts.overlay",
        "faceparts.reference_front",
        "faceparts.reference_side",
    }
    metrics = {metric["key"]: metric for metric in result["metrics"]}
    assert metrics["faceparts.face_shape"]["value"] == "oval"
    assert set(metrics["faceparts.face_shape"]["detail"]["ratios"]) == {
        "widthToHeight",
        "jawToCheek",
        "foreheadToCheek",
    }
    assert metrics["faceparts.frames_used"]["value"] == 30
    assert len(metrics["faceparts.frames_used"]["detail"]["yawRangeDeg"]) == 2
    for artifact in result["artifacts"]:
        assert (job / "stages" / "faceparts" / artifact["path"]).stat().st_size > 0


def test_depth_measures_are_capped_and_flagged(fixture_run) -> None:
    job, _ = fixture_run
    spec = read_spec(job)
    for name in ("nose.tipProjection", "jaw.chinProjection"):
        assert lookup(spec, name)["confidence"] <= 0.4
    assert lookup(spec, "asymmetry.eyeHeightDiff")["confidence"] == 0.0
    assert lookup(spec, "face.width")["confidence"] > 0.8


def test_colors_come_from_the_appearance_stage(fixture_run) -> None:
    job, _ = fixture_run
    assert read_spec(job)["colors"]["skin"] == "#C8967D"


def test_without_appearance_colors_are_null(tmp_path: Path) -> None:
    job = fixture_job(tmp_path)
    set_stage_result(job, "appearance", None)
    run_main("faceparts", main, job)
    spec = read_spec(job)
    assert spec["colors"] == {"skin": None, "hair": None, "iris": None, "lip": None}
    assert any("色は測っていません" in note for note in spec["notes"])


def parse_tables(brief: str) -> dict[str, list[list[str]]]:
    sections: dict[str, list[list[str]]] = {}
    current = ""
    for line in brief.splitlines():
        if line.startswith("## "):
            current = line[3:]
            sections[current] = []
        elif line.startswith("|") and current:
            sections[current].append([cell.strip() for cell in line.strip("|").split("|")])
    return sections


def test_brief_has_all_headings_and_matches_the_spec(fixture_run) -> None:
    job, _ = fixture_run
    brief = (job / "stages" / "faceparts" / "modeling-brief.md").read_text("utf-8")
    headings = re.findall(r"^## (.+)$", brief, flags=re.MULTILINE)
    assert all(heading in headings for heading in HEADINGS)
    assert [heading for heading in headings if heading in HEADINGS] == list(HEADINGS)
    assert brief.startswith("# 顔パーツの計測結果（モデリング用）")
    spec = read_spec(job)
    tables = parse_tables(brief)
    checked = 0
    for section in ("全体", "目", "眉", "鼻", "口", "あご", "左右差"):
        for label, value, _unit, confidence in tables[section][2:]:
            if not value or label == "顔の形":
                continue
            matches = [
                measure
                for measure in flatten(spec)
                if measure["value"] is not None
                and f"{measure['value']:.3f}" == value
                and f"{measure['confidence']:.2f}" == confidence
            ]
            assert matches, (section, label, value)
            checked += 1
    assert checked >= 40
    for name, x, y, z in tables["特徴点の座標"][2:]:
        assert [float(x), float(y), float(z)] == pytest.approx(spec["keypoints"][name], abs=1e-3)
    assert len(tables["特徴点の座標"]) - 2 == 32
    colors = {row[0]: row[1] for row in tables["色"][2:]}
    assert colors["肌"] == spec["colors"]["skin"]


def flatten(node: Any) -> list[dict[str, Any]]:
    if isinstance(node, dict):
        if {"value", "unit", "confidence", "sd"} <= node.keys():
            return [node]
        return [found for child in node.values() for found in flatten(child)]
    return []


def test_brief_lists_low_confidence_items(fixture_run) -> None:
    job, _ = fixture_run
    brief = (job / "stages" / "faceparts" / "modeling-brief.md").read_text("utf-8")
    low = brief.split("## 信頼度が低い項目")[1].split("## ")[0]
    assert "nose.tipProjection" in low
    assert "jaw.chinProjection" in low
    assert "asymmetry.eyeHeightDiff" in low
    assert "face.width" not in low
    assert "web-blender" in brief.split("## web-blender での使い方")[1]
    assert "spec.json" in brief.split("## 添付")[1]
    assert "reference-side.jpg" in brief.split("## 添付")[1]


def test_left_and_right_are_not_swapped(tmp_path: Path) -> None:
    scenario = default_scenario()
    scenario.scale_x = 1.2
    job = synthetic_job(tmp_path, scenario=scenario)
    result = run_main("faceparts", main, job)
    assert result["status"] == "ok"
    spec = read_spec(job)
    ratio = spec["eyes"]["left"]["width"]["value"] / spec["eyes"]["right"]["width"]["value"]
    assert ratio == pytest.approx(1.2, abs=0.05)
    # 動画が無いので画像は作らず、その旨を書く。
    assert {artifact["name"] for artifact in result["artifacts"]} == {"faceparts.spec", "faceparts.brief"}
    assert any("画像" in note for note in spec["notes"])


def test_no_side_frames_means_no_side_reference(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, scenario=scenario_of(60), video=True)
    result = run_main("faceparts", main, job)
    assert result["status"] == "ok"
    names = {artifact["name"] for artifact in result["artifacts"]}
    assert "faceparts.reference_side" not in names
    assert {"faceparts.overlay", "faceparts.reference_front"} <= names
    assert not (job / "stages" / "faceparts" / "reference-side.jpg").exists()
    assert any("横向きのフレームが無い" in note for note in read_spec(job)["notes"])


def test_too_few_frontal_frames_is_skipped(tmp_path: Path) -> None:
    result = run_main("faceparts", main, synthetic_job(tmp_path, scenario=scenario_of(5)))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")
    assert "足りません" in result["message"]


def test_expression_frames_are_not_mixed_in(tmp_path: Path) -> None:
    scenario = scenario_of(60)
    scenario.jaw_open[:] = 0.5
    result = run_main("faceparts", main, synthetic_job(tmp_path, scenario=scenario))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_no_face_is_skipped(tmp_path: Path) -> None:
    scenario = scenario_of(60)
    scenario.present[:] = False
    result = run_main("faceparts", main, synthetic_job(tmp_path, scenario=scenario))
    assert (result["status"], result["reason"]) == ("skipped", "no_face")


def test_missing_consent_is_skipped(tmp_path: Path) -> None:
    result = run_main("faceparts", main, synthetic_job(tmp_path, scopes=["vitals"]))
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")


@pytest.mark.sample
def test_real_sample_runs(tmp_path: Path) -> None:
    source = repo_root() / "data" / "samples" / "job-self"
    if not (source / "stages" / "prepare" / "facetrack.npz").exists():
        pytest.skip("data/samples/job-self がありません")
    import shutil

    job = tmp_path / "job"
    shutil.copytree(source, job)
    manifest = json.loads((job / "manifest.json").read_text("utf-8"))
    manifest.update(jobDir=str(job), dataDir=str(tmp_path), modelsDir=str(tmp_path / "models"))
    manifest["scopes"] = sorted({*manifest["scopes"], "faceparts"})
    (job / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    result = run_main("faceparts", main, job)
    assert result["status"] in {"ok", "skipped"}
    if result["status"] == "ok":
        assert validation_errors("faceparts", read_spec(job)) == []


def test_images_that_cannot_be_read_are_left_out(tmp_path: Path) -> None:
    scenario = scenario_of(60, yaw=np.linspace(5.0, 0.0, 60))
    scenario.jaw_open = np.linspace(0.0, 0.09, 60)
    job = synthetic_job(tmp_path, scenario=scenario)
    write_pulse_video(tmp_path / "source.mp4", scenario_of(30))
    result = run_main("faceparts", main, job)
    names = {artifact["name"] for artifact in result["artifacts"]}
    assert "faceparts.reference_front" in names
    assert "faceparts.overlay" not in names
