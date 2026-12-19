import numpy as np
import pytest

from fd_faceparts.aggregate import build_measure, depth_agreement, stability, summarize


def test_summarize_ignores_non_finite_values() -> None:
    assert summarize(np.array([1.0, 2.0, np.nan, 3.0])) == (2.0, pytest.approx(np.std([1, 2, 3])))
    assert summarize(np.array([np.nan])) == (None, None)


def test_steady_values_keep_the_scale_confidence() -> None:
    measure, reason = build_measure(np.full(20, 50.0), "mm", 0.9)
    assert measure == {"value": 50.0, "unit": "mm", "confidence": 0.9, "sd": 0.0}
    assert reason is None


def test_scattered_values_lower_confidence() -> None:
    rng = np.random.default_rng(0)
    steady, _ = build_measure(50.0 + rng.normal(0, 0.1, 30), "mm", 0.9)
    noisy, reason = build_measure(50.0 + rng.normal(0, 8.0, 30), "mm", 0.9)
    assert noisy["confidence"] < steady["confidence"]
    assert noisy["confidence"] < 0.5
    assert reason == "フレーム間のばらつきが大きいため"
    assert stability(50.0, 0.0) == 1.0


def test_angles_and_ratios_do_not_use_the_scale_confidence() -> None:
    angle, _ = build_measure(np.full(5, 10.0), "deg", 0.3)
    length, reason = build_measure(np.full(5, 10.0), "mm", 0.3)
    assert angle["confidence"] == 1.0
    assert length["confidence"] == 0.3
    assert reason == "縮尺（虹彩の直径）の信頼度が低いため"


def test_depth_confidence_is_capped() -> None:
    measure, reason = build_measure(np.full(5, 15.0), "mm", 0.9, depth=True)
    assert measure["confidence"] == 0.4
    assert reason == "奥行き（z）は単眼の映像からの推定のため"


def test_depth_confidence_falls_when_side_frames_disagree() -> None:
    agree, _ = build_measure(np.full(5, 15.0), "mm", 0.9, depth=True, side_values=np.full(5, 15.0))
    differ, reason = build_measure(np.full(5, 15.0), "mm", 0.9, depth=True, side_values=np.full(5, 25.0))
    assert agree["confidence"] == 0.4
    assert differ["confidence"] == 0.2
    assert reason is not None
    assert depth_agreement(15.0, np.full(2, 100.0)) == 1.0


def test_unmeasurable_value_is_null() -> None:
    measure, reason = build_measure(np.array([np.nan, np.nan]), "mm", 0.9)
    assert measure["value"] is None
    assert measure["confidence"] == 0.0
    assert reason == "測れませんでした"
