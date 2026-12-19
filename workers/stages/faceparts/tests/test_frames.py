import dataclasses
from pathlib import Path

import numpy as np
import pytest
from fd_common.prepare import load_prepare
from fd_common.synthetic import default_scenario
from fd_common.testing import synthetic_job

from fd_faceparts.frames import MAX_FRONTAL, MAX_SIDE, NEUTRAL_LIMITS, expression_score, select_frames, spread


@pytest.fixture
def prep(tmp_path: Path):
    return load_prepare(synthetic_job(tmp_path) / "stages" / "prepare")


def test_selects_scattered_frontal_frames_and_both_sides(prep) -> None:
    selection = select_frames(prep)
    assert selection.frontal.size == MAX_FRONTAL
    assert 0 < selection.side_left.size <= MAX_SIDE
    assert 0 < selection.side_right.size <= MAX_SIDE
    assert (prep.head_euler[selection.side_left, 0] < -20).all()
    assert (prep.head_euler[selection.side_right, 0] > 20).all()
    assert (np.abs(prep.head_euler[selection.frontal]) < 8).all()
    times = prep.t[selection.frontal]
    assert times[-1] - times[0] > 5.0
    assert set(selection.all) == set(selection.frontal) | set(selection.side)
    assert selection.present_count == int(prep.present.sum())


@pytest.mark.parametrize("name", list(NEUTRAL_LIMITS))
def test_frames_with_an_expression_are_excluded(prep, name: str) -> None:
    blendshapes = prep.blendshapes.copy()
    column = prep.blendshape_names.index(name)
    before = select_frames(prep)
    blendshapes[before.frontal[:5], column] = NEUTRAL_LIMITS[name] + 0.05
    after = select_frames(dataclasses.replace(prep, blendshapes=blendshapes))
    assert not set(before.frontal[:5]) & set(after.frontal)
    assert expression_score(dataclasses.replace(prep, blendshapes=blendshapes))[before.frontal[0]] > 0


def test_unusable_and_missing_frames_are_excluded(prep) -> None:
    quality = {
        "version": 1,
        "segments": [
            {**segment, "usable": segment["t0"] >= 1.0, "reasons": [] if segment["t0"] >= 1 else ["too_dark"]}
            for segment in prep.quality["segments"]
        ],
    }
    landmarks = prep.landmarks.copy()
    landmarks[100] = np.nan
    selection = select_frames(dataclasses.replace(prep, quality=quality, landmarks=landmarks))
    assert (prep.t[selection.frontal] >= 1.0).all()
    assert 100 not in selection.frontal


def test_spread_keeps_short_lists() -> None:
    assert spread(np.arange(5), 30).tolist() == [0, 1, 2, 3, 4]
    assert spread(np.arange(100), 4).tolist() == [0, 33, 66, 99]


def test_no_side_frames_without_turning(tmp_path: Path) -> None:
    scenario = default_scenario()
    scenario.yaw = scenario.yaw * 0
    selection = select_frames(load_prepare(synthetic_job(tmp_path, scenario=scenario) / "stages" / "prepare"))
    assert selection.side.size == 0
    assert selection.frontal.size == MAX_FRONTAL
