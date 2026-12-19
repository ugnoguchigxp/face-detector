from pathlib import Path

import numpy as np
from fd_common.prepare import load_prepare
from fd_common.synthetic import default_scenario
from fd_common.testing import synthetic_job
from fd_common.video import Frame

from fd_ethnicity.frames import (
    INPUT_SIZE,
    MAX_FRAMES,
    crop_face,
    read_faces,
    select_frames,
    to_model_input,
)


def prep_of(tmp_path: Path, **overrides: np.ndarray):
    scenario = default_scenario()
    for key, value in overrides.items():
        setattr(scenario, key, value)
    return load_prepare(synthetic_job(tmp_path, scenario=scenario) / "stages" / "prepare")


def test_select_frames_are_frontal_usable_and_spread_out(tmp_path: Path) -> None:
    prep = prep_of(tmp_path)
    chosen = select_frames(prep)
    assert len(chosen) == MAX_FRAMES
    assert chosen == sorted(chosen)
    assert np.all(np.abs(prep.head_euler[chosen, :2]) < 15.0)
    assert prep.usable_mask()[chosen].all()
    assert prep.t[chosen][-1] - prep.t[chosen][0] > 8.0  # 候補全体にまたがる


def test_select_frames_returns_every_candidate_when_few(tmp_path: Path) -> None:
    scenario = default_scenario()
    yaw = np.full_like(scenario.t, 40.0)
    yaw[[10, 20]] = 5.0
    prep = prep_of(tmp_path, yaw=yaw)
    assert select_frames(prep) == [10, 20]


def test_select_frames_ignores_turned_or_tilted_faces(tmp_path: Path) -> None:
    scenario = default_scenario()
    prep = prep_of(tmp_path, pitch=np.full_like(scenario.t, 20.0))
    assert select_frames(prep) == []


def test_select_frames_limit_is_respected(tmp_path: Path) -> None:
    assert len(select_frames(prep_of(tmp_path), limit=3)) == 3


def test_crop_face_is_square_resized_and_pads_outside_with_black() -> None:
    rgb = np.full((100, 200, 3), 200, dtype=np.uint8)
    inside = crop_face(rgb, np.array([0.4, 0.3, 0.6, 0.7], dtype=np.float32))
    assert inside.shape == (INPUT_SIZE, INPUT_SIZE, 3)
    assert inside.dtype == np.uint8
    assert inside.mean() > 190
    edge = crop_face(rgb, np.array([0.0, 0.0, 0.2, 0.4], dtype=np.float32))
    assert edge[0, 0].max() == 0  # 画像の外
    assert edge[-1, -1].min() > 150  # 画像の中


def test_crop_face_entirely_outside_is_black() -> None:
    rgb = np.full((50, 50, 3), 255, dtype=np.uint8)
    assert crop_face(rgb, np.array([2.0, 2.0, 2.2, 2.2], dtype=np.float32)).max() == 0


def test_to_model_input_normalizes_like_imagenet() -> None:
    grey = np.full((INPUT_SIZE, INPUT_SIZE, 3), 128, dtype=np.uint8)
    batch = to_model_input([grey, grey])
    assert batch.shape == (2, 3, INPUT_SIZE, INPUT_SIZE)
    assert batch.dtype == np.float32
    expected = (128 / 255 - np.array([0.485, 0.456, 0.406])) / np.array([0.229, 0.224, 0.225])
    assert np.allclose(batch[0, :, 0, 0], expected, atol=1e-5)


def test_read_faces_reads_only_the_selected_frames(tmp_path: Path) -> None:
    prep = prep_of(tmp_path)
    seen: list[int] = []

    def reader(path: object, stop: int | None = None):
        assert stop == 31
        for index in range(stop):
            seen.append(index)
            yield Frame(index, index / 30, np.full((120, 160, 3), 90, dtype=np.uint8))

    used, batch = read_faces("ignored.mp4", prep, [5, 30], reader=reader)
    assert used == [5, 30]
    assert batch.shape == (2, 3, INPUT_SIZE, INPUT_SIZE)
    assert seen == list(range(31))


def test_read_faces_with_nothing_selected_or_nothing_readable(tmp_path: Path) -> None:
    prep = prep_of(tmp_path)
    assert read_faces("x.mp4", prep, [])[0] == []
    used, batch = read_faces("x.mp4", prep, [4], reader=lambda path, stop=None: iter(()))
    assert used == []
    assert batch.shape[0] == 0
