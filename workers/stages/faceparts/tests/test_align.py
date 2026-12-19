import itertools

import numpy as np
import pytest
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT, named_points
from fd_common.synthetic import expected_measurements
from helpers import landmarks_of, scenario_of

from fd_faceparts.align import head_frame, level_roll, pupil_distance, to_head_pixels

EXPECTED = expected_measurements()["keypoints"]


def aligned(yaw, pitch, roll, **kwargs) -> np.ndarray:
    count = len(yaw)
    landmarks = landmarks_of(scenario_of(count, yaw=yaw, pitch=pitch, roll=roll, **kwargs))
    return head_frame(to_head_pixels(landmarks, 640, 480), np.arange(10), 0.5)


def test_frontal_points_use_the_head_coordinate_system() -> None:
    points = aligned([0.0] * 10, 0.0, 0.0)[0]
    key = named_points(points)
    assert key["pupil_l"][0] > 0 > key["pupil_r"][0]
    assert key["pupil_l"][0] == pytest.approx(-key["pupil_r"][0])
    assert key["pupil_l"][1] == pytest.approx(0.0, abs=1e-6)
    assert key["pupil_r"][1] == pytest.approx(0.0, abs=1e-6)
    assert key["brow_peak_l"][1] > 0
    assert key["chin_tip"][1] < 0
    assert key["nose_tip"][2] > 0
    assert (points[IRIS_LEFT["center"]] + points[IRIS_RIGHT["center"]]) / 2 == pytest.approx(0, abs=1e-6)
    assert pupil_distance(points) == pytest.approx(63.02, abs=0.05)


def test_rotation_is_removed() -> None:
    combos = list(itertools.product((-30.0, 30.0), (-15.0, 15.0), (-10.0, 10.0)))
    yaw, pitch, roll = (np.array([0.0] * 10 + [c[i] for c in combos]) for i in range(3))
    result = aligned(yaw, pitch, roll)
    for frame in result:
        key = named_points(frame)
        for name, expected in EXPECTED.items():
            assert np.abs(key[name] - np.array(expected)).max() < 1.0, name


def test_distance_to_camera_is_normalized() -> None:
    counts = 12
    near = landmarks_of(scenario_of(counts, px_per_mm=2.0))
    far = landmarks_of(scenario_of(counts, px_per_mm=1.0))
    # 近いフレームと遠いフレームが混ざっていても、同じ寸法になる。
    mixed = np.concatenate([near[:10], far[:2]])
    result = head_frame(to_head_pixels(mixed, 640, 480), np.arange(10), 0.5)
    assert pupil_distance(result[-1]) == pytest.approx(pupil_distance(result[0]), rel=1e-3)


def test_level_roll_makes_pupils_horizontal() -> None:
    points = np.zeros((478, 3))
    points[IRIS_LEFT["center"]] = [10.0, 5.0, 0.0]
    points[IRIS_RIGHT["center"]] = [-10.0, -5.0, 0.0]
    leveled = level_roll(points)
    assert leveled[IRIS_LEFT["center"]][1] == pytest.approx(0.0, abs=1e-9)
    assert leveled[IRIS_LEFT["center"]][0] > 0
