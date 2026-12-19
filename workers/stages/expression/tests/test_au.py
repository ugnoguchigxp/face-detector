import numpy as np
import pytest
from fd_common.facemesh import BLENDSHAPE_NAMES

from fd_expression.au import AU_NAMES, MissingBlendshapeError, compute_aus, downsample

NAMES = list(BLENDSHAPE_NAMES)

EXPECTED = {
    "AU01": {"browInnerUp": 1.0},
    "AU02": {"browOuterUpLeft": 1.0, "browOuterUpRight": 1.0},
    "AU04": {"browDownLeft": 1.0, "browDownRight": 1.0},
    "AU05": {"eyeWideLeft": 1.0, "eyeWideRight": 1.0},
    "AU06": {"cheekSquintLeft": 1.0, "cheekSquintRight": 1.0},
    "AU07": {"eyeSquintLeft": 1.0, "eyeSquintRight": 1.0},
    "AU09": {"noseSneerLeft": 1.0, "noseSneerRight": 1.0},
    "AU10": {"mouthUpperUpLeft": 1.0, "mouthUpperUpRight": 1.0},
    "AU12": {"mouthSmileLeft": 1.0, "mouthSmileRight": 1.0},
    "AU14": {"mouthDimpleLeft": 1.0, "mouthDimpleRight": 1.0},
    "AU15": {"mouthFrownLeft": 1.0, "mouthFrownRight": 1.0},
    "AU17": {"mouthShrugLower": 1.0},
    "AU20": {"mouthStretchLeft": 1.0, "mouthStretchRight": 1.0},
    "AU23": {"mouthPressLeft": 1.0, "mouthPressRight": 1.0},
    "AU25": {"mouthLowerDownLeft": 1.0, "mouthLowerDownRight": 1.0},
    "AU26": {"jawOpen": 1.0},
    "AU45": {"eyeBlinkLeft": 1.0, "eyeBlinkRight": 1.0},
}


def frame(**values: float) -> np.ndarray:
    row = np.zeros((1, len(NAMES)), dtype=np.float32)
    for name, value in values.items():
        row[0, NAMES.index(name)] = value
    return row


@pytest.mark.parametrize("au", sorted(EXPECTED))
def test_only_the_matching_au_responds(au: str) -> None:
    result = compute_aus(NAMES, frame(**EXPECTED[au]))
    assert set(result) == set(AU_NAMES)
    for name, value in result.items():
        if name == au:
            assert value[0] == pytest.approx(1.0)
        elif au == "AU26" and name == "AU25":
            assert value[0] == pytest.approx(0.5)  # jawOpen × 0.5
        else:
            assert value[0] == 0.0, name


def test_left_and_right_are_averaged() -> None:
    result = compute_aus(NAMES, frame(mouthSmileLeft=0.8, mouthSmileRight=0.2))
    assert result["AU12"][0] == pytest.approx(0.5)


def test_au25_takes_the_larger_of_lip_and_half_jaw() -> None:
    result = compute_aus(NAMES, frame(mouthLowerDownLeft=0.3, mouthLowerDownRight=0.1, jawOpen=0.8))
    assert result["AU25"][0] == pytest.approx(0.4)
    result = compute_aus(NAMES, frame(mouthLowerDownLeft=0.3, mouthLowerDownRight=0.3, jawOpen=0.2))
    assert result["AU25"][0] == pytest.approx(0.3)


def test_lookup_is_by_name_not_position() -> None:
    reordered = list(reversed(NAMES))
    row = np.zeros((1, len(NAMES)), dtype=np.float32)
    row[0, reordered.index("jawOpen")] = 0.7
    assert compute_aus(reordered, row)["AU26"][0] == pytest.approx(0.7)


def test_missing_frames_stay_missing() -> None:
    row = np.full((2, len(NAMES)), np.nan, dtype=np.float32)
    assert np.isnan(compute_aus(NAMES, row)["AU12"]).all()


def test_missing_blendshape_name_is_explained() -> None:
    names = [name for name in NAMES if name != "mouthSmileLeft"]
    with pytest.raises(MissingBlendshapeError, match=r"AU12.*mouthSmileLeft"):
        compute_aus(names, np.zeros((1, len(names)), dtype=np.float32))


def test_downsample_averages_each_tenth_of_a_second() -> None:
    t = np.arange(30) / 30.0
    series = np.where(t < 0.5, 0.2, np.nan)
    times, out = downsample(t, {"AU12": series})
    assert times[:3].tolist() == pytest.approx([0.0, 0.1, 0.2])
    assert out["AU12"][0] == pytest.approx(0.2)
    assert np.isnan(out["AU12"][-1])
