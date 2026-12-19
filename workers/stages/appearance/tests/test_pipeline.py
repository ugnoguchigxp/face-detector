import json
from pathlib import Path

import numpy as np
import pytest
from fd_common.prepare import load_prepare
from fd_common.synthetic import default_scenario
from fd_common.testing import run_main, synthetic_job
from fd_common.video import iter_frames
from PIL import Image
from support import (
    BROWN_EYE,
    HAIR,
    band_pixels,
    band_segmenter,
    frame_source,
    opener,
    paint_face,
)

from fd_appearance import __main__ as entry
from fd_appearance import color
from fd_appearance.__main__ import main
from fd_appearance.pipeline import Deps, run
from fd_appearance.weights import ModelUnavailableError

BAND = (-0.15, 0.0)
CHEEK = (200, 150, 125)


def metrics_of(result: dict) -> dict:
    return {metric["key"]: metric for metric in result["metrics"]}


def run_with(tmp_path: Path, *, image_kwargs=None, segmenter=None, scenario=None, scopes=None, deps=None):
    scenario = scenario or default_scenario()
    job = synthetic_job(tmp_path, scenario=scenario, **({"scopes": scopes} if scopes else {}))
    prep = load_prepare(job / "stages" / "prepare")
    landmarks, box = prep.landmarks[0], prep.box[0]
    kwargs = {"cheek": CHEEK, "under_eye": (150, 110, 100), **(image_kwargs or {})}
    if "hair" not in kwargs:
        kwargs["hair"] = (HAIR, band_pixels(box, BAND, scenario.width, scenario.height))
    face = paint_face(landmarks, scenario.width, scenario.height, **kwargs)
    chosen = segmenter if segmenter is not None else band_segmenter(box, BAND)
    deps = deps or Deps(frames=frame_source(face.image), open_segmenter=opener(chosen))
    result = run_main("appearance", lambda ctx: run(ctx, deps), job)
    return job, result, face


def test_full_run_produces_all_metrics_and_artifacts(tmp_path) -> None:
    job, result, _face = run_with(tmp_path)
    assert (result["status"], result["reason"]) == ("ok", None)
    metrics = metrics_of(result)
    assert set(metrics) == {
        "appearance.eye_color",
        "appearance.hair_color",
        "appearance.skin_tone",
        "appearance.dark_circle",
        "appearance.complexion_redness",
    }
    eye = metrics["appearance.eye_color"]
    assert eye["value"] == color.classify_eye(color.srgb_to_lab(np.array(BROWN_EYE, dtype=np.uint8)))
    assert color.delta_e(color.hex_to_lab(eye["detail"]["hex"]), color.srgb_to_lab(np.array(BROWN_EYE))) < 3.0
    assert 0.0 < eye["confidence"] <= 0.9
    assert eye["quality"]["usableRatio"] == 1.0
    assert metrics["appearance.hair_color"]["value"] == "black"
    assert metrics["appearance.hair_color"]["detail"]["grayRatio"] == 0.0
    skin = metrics["appearance.skin_tone"]
    assert 1 <= skin["value"] <= 10
    assert skin["unit"] == "monk_scale"
    assert set(skin["detail"]) == {"hex", "lab", "itaDeg"}
    dark = metrics["appearance.dark_circle"]
    assert dark["value"] > 10.0
    assert dark["detail"]["type"] in {"pigmented", "vascular"}
    assert dark["detail"]["left"] == pytest.approx(dark["detail"]["right"], abs=0.5)
    redness = metrics["appearance.complexion_redness"]
    assert redness["detail"]["calibrated"] is False
    assert redness["detail"]["hemoglobinIndex"] is not None
    assert redness["detail"]["melaninIndex"] is not None
    assert redness["value"] == pytest.approx(color.srgb_to_lab(np.array(CHEEK))[1], abs=1.0)
    for metric in metrics.values():
        assert (
            "照明の影響を受けます。同じ環境で撮った動画どうしの比較に使ってください"
            in metric["quality"]["notes"]
        )
        assert metric["window"]["t1"] > metric["window"]["t0"]
    assert any("絶対値に意味がなく" in note for note in redness["quality"]["notes"])
    # 成果物（画像）が実際にあり、開ける。
    names = {artifact["name"]: artifact for artifact in result["artifacts"]}
    assert set(names) == {"appearance.roi_overlay", "appearance.swatches"}
    stage_dir = job / "stages" / "appearance"
    for artifact in names.values():
        assert Image.open(stage_dir / artifact["path"]).format == "JPEG"
    assert [model["name"] for model in result["models"]] == ["MediaPipe Selfie Multiclass Segmenter 256x256"]
    assert result["models"][0]["license"] == "Apache-2.0"


def test_result_has_no_ethnicity_metric_or_wording(tmp_path) -> None:
    _, result, _ = run_with(tmp_path)
    text = json.dumps(result, ensure_ascii=False).lower()
    for word in ("ethnic", "race", "racial", "caucasian", "asian", "african", "人種", "民族", "white skin"):
        assert word not in text
    assert not any(metric["key"].startswith("ethnicity") for metric in result["metrics"])


def test_unequal_dark_circles_are_reported_per_side(tmp_path) -> None:
    # 対象者の左（画面の右）だけ目の下が暗い。
    _, result, _ = run_with(
        tmp_path, image_kwargs={"under_eye": {"left": (140, 105, 95), "right": (200, 150, 125)}}
    )
    detail = metrics_of(result)["appearance.dark_circle"]["detail"]
    assert detail["left"] > 15.0
    assert abs(detail["right"]) < 1.0


def test_no_dark_circle_when_under_eye_matches_the_cheek(tmp_path) -> None:
    _, result, _ = run_with(tmp_path, image_kwargs={"under_eye": None})
    dark = metrics_of(result)["appearance.dark_circle"]
    assert abs(dark["value"]) < 0.6
    assert dark["detail"]["type"] == "none"


def test_small_hair_region_gives_null_hair_color(tmp_path) -> None:
    scenario = default_scenario()
    box = load_prepare(synthetic_job(tmp_path / "probe", scenario=scenario) / "stages" / "prepare").box[0]
    tiny = (-0.01, 0.0)
    _, result, _ = run_with(
        tmp_path / "run",
        scenario=scenario,
        image_kwargs={"hair": (HAIR, band_pixels(box, tiny, scenario.width, scenario.height))},
        segmenter=band_segmenter(box, tiny),
    )
    hair = metrics_of(result)["appearance.hair_color"]
    assert result["status"] == "ok"
    assert hair["value"] is None
    assert hair["confidence"] is None
    assert hair["detail"] == {}
    assert any("5%" in note for note in hair["quality"]["notes"])
    assert metrics_of(result)["appearance.eye_color"]["value"] is not None


def test_small_iris_gives_null_eye_color(tmp_path) -> None:
    scenario = default_scenario()
    scenario.px_per_mm = 1.0  # 両目の間隔 62 画素（品質は使える）、虹彩の直径 11.7 画素
    _, result, face = run_with(tmp_path, scenario=scenario)
    assert face.regions.iris["left"].r * 2 < 12
    assert result["status"] == "ok"
    eye = metrics_of(result)["appearance.eye_color"]
    assert eye["value"] is None
    assert any("12 画素" in note for note in eye["quality"]["notes"])
    assert metrics_of(result)["appearance.skin_tone"]["value"] is not None


def test_segmenter_unavailable_leaves_hair_null_and_records_no_model(tmp_path) -> None:
    def missing(_models_dir):
        raise ModelUnavailableError("offline")

    scenario = default_scenario()
    job = synthetic_job(tmp_path, scenario=scenario)
    prep = load_prepare(job / "stages" / "prepare")
    face = paint_face(prep.landmarks[0], scenario.width, scenario.height, cheek=CHEEK)
    deps = Deps(frames=frame_source(face.image), open_segmenter=missing)
    result = run_main("appearance", lambda ctx: run(ctx, deps), job)
    assert result["status"] == "ok"
    assert result["models"] == []
    hair = metrics_of(result)["appearance.hair_color"]
    assert hair["value"] is None
    assert any("分割モデルを入手できなかった" in note for note in hair["quality"]["notes"])
    assert metrics_of(result)["appearance.skin_tone"]["value"] is not None


def test_fewer_than_three_usable_frames_is_skipped(tmp_path) -> None:
    scenario = default_scenario()
    scenario.yaw[:] = 40.0
    scenario.yaw[10:12] = 0.0  # 正面に近いのは 2 枚だけ
    job = synthetic_job(tmp_path, scenario=scenario)
    deps = Deps(frames=frame_source(np.zeros((480, 640, 3), dtype=np.uint8)), open_segmenter=opener(None))
    result = run_main("appearance", lambda ctx: run(ctx, deps), job)
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")
    assert result["metrics"] == []


def test_skipped_when_the_video_yields_too_few_frames(tmp_path) -> None:
    scenario = default_scenario()
    job = synthetic_job(tmp_path, scenario=scenario)

    def short(_path, start=0, stop=None, step=1):
        yield from frame_source(np.zeros((480, 640, 3), dtype=np.uint8))(None, 0, 2)

    deps = Deps(frames=short, open_segmenter=opener(None))
    result = run_main("appearance", lambda ctx: run(ctx, deps), job)
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_scope_missing_skips_without_running(tmp_path) -> None:
    job = synthetic_job(tmp_path, scopes=("vitals",))
    result = run_main("appearance", main, job)
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")


def test_main_wires_the_real_frame_reader_and_segmenter(tmp_path, monkeypatch) -> None:
    seen = {}
    monkeypatch.setattr(entry, "run", lambda ctx, deps: seen.update(deps=deps))
    run_main("appearance", main, synthetic_job(tmp_path))
    assert seen["deps"].frames is iter_frames
    assert seen["deps"].open_segmenter is entry.open_segmenter
