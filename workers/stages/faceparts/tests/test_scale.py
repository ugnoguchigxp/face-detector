import numpy as np
import pytest
from fd_common import StageSkip
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT
from helpers import landmarks_of, scenario_of

from fd_faceparts.scale import SMALL_IRIS_NOTE, confidence_from_variation, estimate_scale, iris_diameters


def test_mm_per_pixel_matches_known_iris_diameter() -> None:
    landmarks = landmarks_of(scenario_of(12))
    right, left = iris_diameters(landmarks, 640, 480)
    assert right[0] == pytest.approx(23.4, rel=1e-3)
    assert left[0] == pytest.approx(23.4, rel=1e-3)
    estimate = estimate_scale(landmarks, 640, 480)
    assert estimate.mm_per_pixel == pytest.approx(0.5, rel=0.01)
    assert estimate.confidence == 0.9
    assert estimate.kept.all()
    assert estimate.notes == []


def test_small_iris_lowers_confidence_and_adds_note() -> None:
    estimate = estimate_scale(landmarks_of(scenario_of(12, px_per_mm=1.0)), 640, 480)
    assert estimate.iris_px < 12
    assert estimate.confidence <= 0.3
    assert SMALL_IRIS_NOTE in estimate.notes


def test_frames_with_mismatched_irises_are_excluded() -> None:
    landmarks = landmarks_of(scenario_of(12))
    ring = IRIS_RIGHT["ring"]
    # 右目の虹彩の横の直径を 30% 縮める（眼鏡などで点がずれた状態）。
    center = landmarks[:3, IRIS_RIGHT["center"], 0]
    landmarks[:3, ring[0], 0] = center + (landmarks[:3, ring[0], 0] - center) * 0.7
    landmarks[:3, ring[2], 0] = center + (landmarks[:3, ring[2], 0] - center) * 0.7
    estimate = estimate_scale(landmarks, 640, 480)
    assert estimate.kept.tolist() == [False] * 3 + [True] * 9
    assert estimate.mm_per_pixel == pytest.approx(0.5, rel=0.01)
    assert any("3 枚" in note for note in estimate.notes)


def test_consistently_mismatched_irises_are_used_with_low_confidence() -> None:
    landmarks = landmarks_of(scenario_of(5))
    landmarks[:, IRIS_LEFT["ring"][0], 0] += 0.02
    estimate = estimate_scale(landmarks, 640, 480)
    assert estimate.kept.all()
    assert estimate.confidence <= 0.3
    assert any("全フレーム" in note for note in estimate.notes)


def test_skips_when_the_iris_cannot_be_measured() -> None:
    landmarks = landmarks_of(scenario_of(5))
    landmarks[:, IRIS_LEFT["ring"], :] = np.nan
    with pytest.raises(StageSkip) as error:
        estimate_scale(landmarks, 640, 480)
    assert error.value.reason == "low_quality"


def test_variation_lowers_confidence() -> None:
    landmarks = np.concatenate(
        [landmarks_of(scenario_of(6, px_per_mm=1.8)), landmarks_of(scenario_of(6, px_per_mm=2.2))]
    )
    steady = estimate_scale(landmarks_of(scenario_of(12)), 640, 480)
    shaky = estimate_scale(landmarks, 640, 480)
    assert shaky.confidence < steady.confidence


@pytest.mark.parametrize(
    ("variation", "expected"), [(0.0, 0.9), (0.02, 0.9), (0.06, 0.6), (0.10, 0.3), (0.5, 0.3)]
)
def test_confidence_from_variation(variation: float, expected: float) -> None:
    assert confidence_from_variation(variation) == pytest.approx(expected)
