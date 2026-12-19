import json
from pathlib import Path

import cv2
import numpy as np
import pytest
from fd_common.contract import validation_errors
from support import box

from fd_prepare.keyframes import blur_regions, crop_keyframe, expand_box, select_keyframes
from fd_prepare.overlay import compose_grid, overlay_indices, render_tile
from fd_prepare.writer import build_meta, write_facetrack, write_jpeg, write_validated_json


def test_select_keyframes_spreads_over_time_and_prefers_frontal_faces() -> None:
    t = np.arange(100) / 10.0
    euler = np.zeros((100, 3), dtype=np.float32)
    euler[:, 0] = 30.0
    for index in (5, 25, 45, 63, 80, 95):
        euler[index] = (1.0, 2.0, 0.0)
    euler[63] = (0.5, 0.5, 0.0)
    chosen = select_keyframes(t, euler, np.ones(100, dtype=bool))
    assert chosen == sorted(chosen) and len(chosen) <= 8
    assert 63 in chosen and 5 in chosen
    assert len({round(t[i] // 1.25) for i in chosen}) == len(chosen)  # 8 区間に 1 枚ずつ以内


def test_select_keyframes_handles_few_or_unusable_frames() -> None:
    t = np.arange(10) / 10.0
    euler = np.zeros((10, 3), dtype=np.float32)
    assert select_keyframes(t, euler, np.zeros(10, dtype=bool)) == []
    only = np.zeros(10, dtype=bool)
    only[3] = True
    assert select_keyframes(t, euler, only) == [3]
    some = np.zeros(10, dtype=bool)
    some[[2, 3, 4]] = True
    assert select_keyframes(t, euler, some) == [2, 3, 4]
    nan_euler = np.full((10, 3), np.nan, dtype=np.float32)
    assert select_keyframes(t, nan_euler, some) == [2, 3, 4]


def test_select_keyframes_skips_empty_time_bins() -> None:
    t = np.array([0.0, 0.1, 9.9, 10.0])
    chosen = select_keyframes(t, np.zeros((4, 3), dtype=np.float32), np.ones(4, dtype=bool), max_count=3)
    assert chosen == [0, 2]  # 真ん中の区間には 1 枚も無い


def test_expand_box_scales_around_the_center_and_clips() -> None:
    assert expand_box(box(0.4, 0.4, 0.6, 0.6)).tolist() == pytest.approx([0.34, 0.34, 0.66, 0.66])
    assert expand_box(box(0.0, 0.0, 0.5, 0.5)).tolist() == pytest.approx([0.0, 0.0, 0.65, 0.65])


def noise(height: int = 200, width: int = 300) -> np.ndarray:
    return np.random.default_rng(1).integers(0, 255, (height, width, 3), dtype=np.uint8)


def sharpness(image: np.ndarray) -> float:
    return float(np.abs(np.diff(image.astype(np.float32), axis=1)).mean())


def test_crop_uses_the_expanded_subject_box_and_blurs_other_faces() -> None:
    rgb = noise()
    subject = box(0.2, 0.3, 0.4, 0.7)
    other = box(0.35, 0.4, 0.55, 0.6)
    crop, region = crop_keyframe(rgb, subject, [other])
    assert region.tolist() == pytest.approx(expand_box(subject).tolist())
    x0, y0 = int(region[0] * 300), int(region[1] * 200)
    assert crop.shape[0] == int(np.ceil(region[3] * 200)) - y0
    plain, _ = crop_keyframe(rgb, subject, [])
    assert np.array_equal(plain, rgb[y0 : y0 + plain.shape[0], x0 : x0 + plain.shape[1]])
    # 他の顔の枠と重なる右端だけがぼける。左側は元のまま。
    assert sharpness(crop[40:70, -15:]) < sharpness(plain[40:70, -15:]) / 2
    assert np.array_equal(crop[:, :20], plain[:, :20])
    assert crop is not rgb


def test_blur_ignores_boxes_outside_the_crop() -> None:
    image = noise(50, 50)
    before = image.copy()
    blur_regions(image, [box(0.8, 0.8, 0.9, 0.9)], (0, 0), (500, 500))
    blur_regions(image, [box(0.0, 0.0, 0.0, 0.0)], (10, 10), (50, 50))
    assert np.array_equal(image, before)


def test_overlay_indices() -> None:
    assert overlay_indices(100) == [0, 20, 40, 59, 79, 99]
    assert overlay_indices(3) == [0, 1, 2]
    assert overlay_indices(1) == [0]
    assert overlay_indices(0) == []


def test_render_tile_marks_the_subject_and_blurs_other_faces() -> None:
    rgb = noise(240, 320)
    landmarks = np.zeros((478, 3), dtype=np.float32)
    landmarks[:, 0], landmarks[:, 1] = 0.3, 0.4
    tile = render_tile(rgb, 1.5, box(0.2, 0.3, 0.4, 0.5), landmarks, [box(0.6, 0.3, 0.8, 0.6)])
    assert tile.shape == (360, 480, 3)
    green = (tile[..., 1] == 220) & (tile[..., 0] == 0) & (tile[..., 2] == 0)
    assert green.sum() > 50
    yellow = (tile[..., 0] == 255) & (tile[..., 1] == 220)
    assert yellow[int(0.4 * 360) - 2 : int(0.4 * 360) + 2, int(0.3 * 480) - 2 : int(0.3 * 480) + 2].any()
    plain = render_tile(rgb, 1.5, None, None, [])
    assert sharpness(tile[130:200, 300:360]) < sharpness(plain[130:200, 300:360]) / 2


def test_compose_grid_fills_missing_tiles_with_black() -> None:
    tiles = [np.full((10, 20, 3), 200, dtype=np.uint8) for _ in range(4)]
    grid = compose_grid(tiles)
    assert grid.shape == (20, 60, 3)
    assert (grid[10:, 20:] == 0).all() and (grid[:10] == 200).all()
    assert compose_grid(tiles[:2]).shape == (10, 60, 3)


def test_write_jpeg_roundtrip(tmp_path: Path) -> None:
    image = np.full((20, 30, 3), (200, 50, 50), dtype=np.uint8)
    write_jpeg(tmp_path / "sub" / "a.jpg", image)
    decoded = cv2.cvtColor(cv2.imread(str(tmp_path / "sub" / "a.jpg")), cv2.COLOR_BGR2RGB)
    assert decoded.shape == (20, 30, 3) and abs(int(decoded[5, 5, 0]) - 200) < 6


def test_build_meta_and_validated_json(tmp_path: Path) -> None:
    video = {
        "durationSec": 2.0, "frameCount": 60, "fps": 30.0, "width": 320, "height": 240,
        "hasAudio": False, "videoCodec": "h264", "bitrateKbps": None,
    }  # fmt: skip
    meta = build_meta(video, subject_present_ratio=0.5, face_count_max=2)
    assert validation_errors("prepare-meta", meta) == []
    write_validated_json(tmp_path / "x" / "meta.json", "prepare-meta", meta)
    assert json.loads((tmp_path / "x" / "meta.json").read_text(encoding="utf-8")) == meta
    with pytest.raises(ValueError, match="violates the prepare-meta contract"):
        write_validated_json(tmp_path / "bad.json", "prepare-meta", {**meta, "frameCount": "x"})
    assert not (tmp_path / "bad.json").exists()


def test_write_facetrack_checks_the_shapes_and_drops_extras(tmp_path: Path) -> None:
    n = 3
    arrays = {
        "t": np.arange(n) / 30.0,
        "present": np.array([True, False, True]),
        "landmarks": np.full((n, 478, 3), np.nan, dtype=np.float32),
        "blendshapes": np.full((n, 52), np.nan, dtype=np.float32),
        "blendshape_names": np.asarray([f"b{i}" for i in range(52)]),
        "head_matrix": np.full((n, 4, 4), np.nan, dtype=np.float32),
        "head_euler": np.full((n, 3), np.nan, dtype=np.float32),
        "box": np.full((n, 4), np.nan, dtype=np.float32),
        "shoulders": np.full((n, 2, 3), np.nan, dtype=np.float32),
        "brightness": np.zeros(n, dtype=np.float32),
    }
    write_facetrack(tmp_path / "facetrack.npz", arrays)
    with np.load(tmp_path / "facetrack.npz", allow_pickle=False) as archive:
        assert "brightness" not in archive.files and len(archive.files) == 9
        assert archive["landmarks"].dtype == np.float32 and archive["present"].dtype == bool
    arrays["box"] = np.zeros((n, 3), dtype=np.float32)
    with pytest.raises(ValueError, match="violates the contract"):
        write_facetrack(tmp_path / "bad.npz", arrays)
