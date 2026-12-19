"""モデルを実際に動かす試験（`wp-check --heavy`）。`data/samples/` が無いと sample 試験は飛ばす。"""

import json
import shutil

import numpy as np
import pytest
from fd_common.contract import repo_root
from fd_common.synthetic import default_scenario, write_manifest
from fd_common.testing import run_main, synthetic_job
from fd_common.video import iter_frames
from support import frame_source, paint_face

from fd_appearance.__main__ import main
from fd_appearance.model_segment import open_segmenter
from fd_appearance.pipeline import Deps, run

MODELS_DIR = repo_root() / "data" / "models" / "appearance"
SAMPLES = repo_root() / "data" / "samples"


@pytest.mark.heavy
def test_real_segmenter_returns_a_probability_map() -> None:
    with open_segmenter(MODELS_DIR) as segment:
        probability = segment(np.full((256, 256, 3), 128, dtype=np.uint8))
    assert probability.shape == (256, 256)
    assert probability.dtype == np.float32
    assert 0.0 <= float(probability.min()) <= float(probability.max()) <= 1.0


@pytest.mark.heavy
def test_stage_runs_with_the_real_segmenter_on_a_synthetic_face(tmp_path) -> None:
    scenario = default_scenario()
    job = synthetic_job(tmp_path, scenario=scenario)
    manifest = json.loads((job / "manifest.json").read_text(encoding="utf-8"))
    manifest["modelsDir"] = str(MODELS_DIR.parent)
    (job / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    from fd_common.prepare import load_prepare

    prep = load_prepare(job / "stages" / "prepare")
    face = paint_face(prep.landmarks[0], scenario.width, scenario.height)
    deps = Deps(frames=frame_source(face.image), open_segmenter=open_segmenter)
    result = run_main("appearance", lambda ctx: run(ctx, deps), job)
    assert result["status"] == "ok"
    assert [model["name"] for model in result["models"]] == ["MediaPipe Selfie Multiclass Segmenter 256x256"]
    assert {metric["key"] for metric in result["metrics"]} >= {"appearance.eye_color", "appearance.skin_tone"}


@pytest.mark.heavy
@pytest.mark.sample
def test_stage_runs_on_the_real_sample_video(tmp_path) -> None:
    video = SAMPLES / "self.mp4"
    prepare = SAMPLES / "job-self" / "stages" / "prepare"
    if not video.is_file() or not prepare.is_dir():
        pytest.skip("data/samples/self.mp4 と data/samples/job-self/ が無い")
    job = tmp_path / "job"
    write_manifest(job, video, ["appearance"], ["prepare", "appearance"])
    manifest = json.loads((job / "manifest.json").read_text(encoding="utf-8"))
    manifest["modelsDir"] = str(MODELS_DIR.parent)
    (job / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    shutil.copytree(prepare, job / "stages" / "prepare")
    result = run_main("appearance", main, job)
    assert result["status"] == "ok"
    assert {metric["key"] for metric in result["metrics"]} == {
        "appearance.eye_color",
        "appearance.hair_color",
        "appearance.skin_tone",
        "appearance.dark_circle",
        "appearance.complexion_redness",
    }
    assert next(iter_frames(video)).rgb.ndim == 3
