from pathlib import Path

import numpy as np
import pytest
from fd_common.facemesh import KEYPOINT_LANDMARKS
from fd_common.synthetic import write_pulse_video
from helpers import landmarks_of, scenario_of

from fd_faceparts import images
from fd_faceparts.images import (
    REFERENCE_SIZE,
    crop_side,
    draw_overlay,
    encode_jpeg,
    frame_pixels,
    initials,
    keypoint_pixels,
    read_frames,
    reference_image,
    reference_transform,
)


def pixels_of(roll: float = 0.0, yaw: float = 0.0) -> np.ndarray:
    return frame_pixels(landmarks_of(scenario_of(1, roll=roll, yaw=yaw))[0], 640, 480)


def test_initials() -> None:
    assert initials("brow_peak_l") == "BPL"
    assert initials("subnasale") == "SU"
    assert initials("stomion") == "ST"
    assert initials("mouth_corner_r") == "MCR"
    labels = [initials(name) for name in KEYPOINT_LANDMARKS]
    assert len(set(labels)) == len(labels)


def test_overlay_marks_subject_left_on_the_right_of_the_image() -> None:
    pixels = pixels_of()
    points = keypoint_pixels(pixels)
    assert points["pupil_l"][0] > points["pupil_r"][0]
    background = np.full((480, 640, 3), 60, dtype=np.uint8)
    values = {"face.width": 150.0, "face.height": None}
    result = draw_overlay(background, pixels, values)
    assert result.shape == background.shape
    assert not np.array_equal(result, background)
    assert (background == 60).all()
    x, y = np.round(points["pupil_l"]).astype(int)
    assert result[y - 1 : y + 2, x - 1 : x + 2].reshape(-1, 3).max(axis=0)[0] > 200


@pytest.mark.parametrize("roll", [0.0, 20.0, -15.0])
def test_reference_transform_levels_and_centers_the_pupils(roll: float) -> None:
    pixels = pixels_of(roll=roll)
    side = crop_side(pixels, None, 1)
    matrix = reference_transform(pixels, side, center_on_pupils=True)
    moved = pixels @ matrix[:, :2].T + matrix[:, 2]
    points = keypoint_pixels(moved)
    assert points["pupil_l"][1] == pytest.approx(points["pupil_r"][1], abs=0.5)
    assert points["pupil_l"][0] > points["pupil_r"][0]
    assert (points["pupil_l"][0] + points["pupil_r"][0]) / 2 == pytest.approx(REFERENCE_SIZE / 2, abs=0.5)
    vertical = (points["forehead_top"][1] + points["chin_tip"][1]) / 2
    assert vertical == pytest.approx(REFERENCE_SIZE / 2, abs=0.5)
    assert abs(points["forehead_top"][1] - points["chin_tip"][1]) == pytest.approx(
        REFERENCE_SIZE / 1.5, rel=0.02
    )


def test_side_reference_is_centered_on_the_face_extent() -> None:
    pixels = pixels_of(yaw=40.0)
    matrix = reference_transform(pixels, crop_side(pixels, None, 1), center_on_pupils=False)
    moved = pixels @ matrix[:, :2].T + matrix[:, 2]
    assert (moved[:, 0].min() + moved[:, 0].max()) / 2 == pytest.approx(REFERENCE_SIZE / 2, abs=0.5)


def test_crop_is_narrower_when_other_faces_may_appear() -> None:
    pixels = pixels_of()
    box = np.array([200.0, 60.0, 440.0, 420.0])
    alone = crop_side(pixels, box, 1)
    crowded = crop_side(pixels, box, 2)
    assert crowded == pytest.approx(1.2 * 360.0)
    assert crowded < alone
    assert crop_side(pixels, None, 2) == alone


def test_reference_image_has_fixed_size() -> None:
    rgb = np.full((480, 640, 3), 100, dtype=np.uint8)
    pixels = pixels_of()
    image = reference_image(
        rgb, reference_transform(pixels, crop_side(pixels, None, 1), center_on_pupils=True)
    )
    assert image.shape == (REFERENCE_SIZE, REFERENCE_SIZE, 3)
    assert encode_jpeg(image)[:2] == b"\xff\xd8"


def test_encode_failure_is_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(images.cv2, "imencode", lambda *_args: (False, None))
    with pytest.raises(RuntimeError):
        encode_jpeg(np.zeros((4, 4, 3), dtype=np.uint8))


def test_read_frames(tmp_path: Path) -> None:
    video = tmp_path / "v.mp4"
    write_pulse_video(video, scenario_of(15))
    frames = read_frames(str(video), [0, 3, 3, 999])
    assert sorted(frames) == [0, 3]
    assert frames[0].shape == (480, 640, 3)
    assert read_frames(str(video), []) == {}
    assert read_frames(str(tmp_path / "missing.mp4"), [0]) == {}
