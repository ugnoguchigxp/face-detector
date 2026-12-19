import json
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import validation_errors
from fd_common.synthetic import default_scenario
from fd_common.testing import run_main, synthetic_job

from fd_ethnicity.__main__ import make_main
from fd_ethnicity.aggregate import CAVEAT, CLASS_IDS
from fd_ethnicity.weights import ModelUnavailableError


class FakeClassifier:
    """試験用の推論器。決まった確率を返し、呼び出しを数える。"""

    def __init__(self, rows: np.ndarray | None = None) -> None:
        self.rows = rows
        self.loads = 0
        self.predicts = 0
        self.batch_shapes: list[tuple[int, ...]] = []

    def load(self, weights: Path) -> "FakeClassifier":
        self.loads += 1
        return self

    def predict(self, batch: np.ndarray) -> np.ndarray:
        self.predicts += 1
        self.batch_shapes.append(batch.shape)
        if self.rows is not None:
            return self.rows[: len(batch)]
        row = np.full(7, 0.2 / 6)
        row[3] = 0.8
        return np.tile(row, (len(batch), 1))


def fake_ensure(models_dir: Path) -> Path:
    return models_dir / "fake.pt"


def job(tmp_path: Path, **kwargs):
    return synthetic_job(tmp_path, video=True, **kwargs)


def run(fake: FakeClassifier, job_dir: Path) -> dict:
    return run_main("ethnicity", make_main(fake.load, fake_ensure), job_dir)


@pytest.mark.parametrize("scopes", [["vitals", "ethnicity"], ["appearance", "vitals"], ["vitals"]])
def test_without_both_consents_the_model_is_never_loaded(tmp_path: Path, scopes: list[str]) -> None:
    fake = FakeClassifier()
    ensured: list[Path] = []
    main = make_main(fake.load, lambda d: ensured.append(d) or d)
    result = run_main("ethnicity", main, job(tmp_path, scopes=scopes))
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")
    assert result["metrics"] == []
    assert fake.loads == 0
    assert fake.predicts == 0
    assert ensured == []


def test_with_both_consents_an_estimate_with_caveat_is_produced(tmp_path: Path) -> None:
    fake = FakeClassifier()
    job_dir = job(tmp_path, scopes=["appearance", "ethnicity"])
    result = run(fake, job_dir)
    assert result["status"] == "ok", result
    assert fake.loads == 1
    assert fake.batch_shapes[0][1:] == (3, 224, 224)
    assert 3 <= fake.batch_shapes[0][0] <= 8
    (metric,) = result["metrics"]
    assert metric["key"] == "ethnicity.estimate"
    assert metric["value"] == "east_asian"
    assert metric["unit"] == "category"
    assert metric["confidence"] == pytest.approx(0.8)
    assert metric["detail"]["caveat"] == CAVEAT
    assert set(metric["detail"]["probabilities"]) == set(CLASS_IDS)
    assert sum(metric["detail"]["probabilities"].values()) == pytest.approx(1.0, abs=0.01)
    assert len(metric["quality"]["notes"]) == 2
    window = metric["window"]
    assert 0.0 <= window["t0"] < window["t1"] < 19.0
    assert 0 < metric["quality"]["usableRatio"] <= 1
    assert result["models"][0]["license"] == "CC-BY-4.0"
    assert validation_errors("stage-result", result) == []
    assert json.loads((job_dir / "stages" / "ethnicity" / "result.json").read_text())["status"] == "ok"


def test_result_has_no_age_gender_or_extra_claims(tmp_path: Path) -> None:
    result = run(FakeClassifier(), job(tmp_path))
    text = json.dumps(result, ensure_ascii=False).lower()
    for word in ("age", "gender", "sex", "nationality", "country"):
        assert f'"{word}"' not in text
    assert result["segments"] == []
    assert result["artifacts"] == []


def test_inconclusive_probabilities_give_null_value_with_caveat(tmp_path: Path) -> None:
    row = np.full(7, 0.55 / 6)
    row[2] = 0.45
    result = run(FakeClassifier(np.tile(row, (8, 1))), job(tmp_path))
    (metric,) = result["metrics"]
    assert result["status"] == "ok"
    assert metric["value"] is None
    assert metric["confidence"] is None
    assert "はっきりした推定は得られませんでした" in metric["quality"]["notes"]
    assert metric["detail"]["caveat"] == CAVEAT


def test_no_images_are_left_in_the_stage_directory(tmp_path: Path) -> None:
    job_dir = job(tmp_path)
    run(FakeClassifier(), job_dir)
    files = [p for p in (job_dir / "stages" / "ethnicity").rglob("*") if p.is_file()]
    assert [p.name for p in files] == ["result.json"]
    leftovers = [
        p for p in job_dir.rglob("*") if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp", ".npy"}
    ]
    assert leftovers == []


def test_too_few_frontal_frames_is_low_quality_and_loads_nothing(tmp_path: Path) -> None:
    scenario = default_scenario()
    scenario.yaw = np.full_like(scenario.t, 30.0)
    fake = FakeClassifier()
    ensured: list[Path] = []
    main = make_main(fake.load, lambda d: ensured.append(d) or d)
    result = run_main("ethnicity", main, synthetic_job(tmp_path, scenario=scenario, video=True))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")
    assert fake.loads == 0
    assert ensured == []


def test_two_frontal_frames_are_not_enough(tmp_path: Path) -> None:
    scenario = default_scenario()
    scenario.yaw = np.full_like(scenario.t, 30.0)
    scenario.yaw[[10, 20]] = 0.0
    result = run(FakeClassifier(), synthetic_job(tmp_path, scenario=scenario, video=True))
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_unreadable_video_is_low_quality(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, video=True)
    manifest = json.loads((job_dir / "manifest.json").read_text())
    from fd_common.synthetic import write_pulse_video

    short = tmp_path / "short.mp4"
    scenario = default_scenario()
    scenario.duration = 0.5
    scenario.present = scenario.present[:15]
    write_pulse_video(short, scenario)
    manifest["videoPath"] = str(short)
    (job_dir / "manifest.json").write_text(json.dumps(manifest))
    result = run(FakeClassifier(), job_dir)
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_unavailable_weights_skip_without_loading_the_model(tmp_path: Path) -> None:
    fake = FakeClassifier()

    def missing(models_dir: Path) -> Path:
        raise ModelUnavailableError("offline")

    result = run_main("ethnicity", make_main(fake.load, missing), job(tmp_path))
    assert (result["status"], result["reason"]) == ("skipped", "model_unavailable")
    assert result["metrics"] == []
    assert fake.loads == 0
