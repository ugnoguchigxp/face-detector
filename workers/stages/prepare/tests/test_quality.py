import numpy as np
import pytest

from fd_prepare.quality import (
    build_quality,
    eye_distance_px,
    segment_count,
    unusable_ranges,
    usable_frame_mask,
)

FPS = 8.0
W = H = 1024


def quality_for(
    *,
    eye: float = 100.0,
    light: float = 128.0,
    step_px: float = 0.0,
    fps: float = 30.0,
    present: np.ndarray | None = None,
    seconds: int = 1,
) -> dict:
    """1 秒（8 フレーム）ごとに同じ値をとる動画の品質。顔の幅は 256 画素。"""
    n = int(seconds * FPS)
    t = np.arange(n) / FPS
    x0 = 0.25 + np.arange(n) * step_px / W
    box = np.stack([x0, np.full(n, 0.25), x0 + 0.25, np.full(n, 0.5)], axis=1)
    return build_quality(
        t=t,
        present=np.ones(n, dtype=bool) if present is None else present,
        box=box,
        eye_distance=np.full(n, eye),
        brightness=np.full(n, light),
        fps=fps,
        duration_sec=float(seconds),
        width=W,
        height=H,
    )


def reasons(quality: dict) -> list[str]:
    return quality["segments"][0]["reasons"]


def test_usable_segment_reports_its_measurements() -> None:
    segment = quality_for(step_px=8.0)["segments"][0]
    assert segment["usable"] is True and segment["reasons"] == []
    assert segment["eyeDistancePx"] == 100.0 and segment["brightness"] == 128.0
    assert segment["motion"] == pytest.approx(8 / 256 / 0.125)
    assert (segment["t0"], segment["t1"]) == (0.0, 1.0)


@pytest.mark.parametrize(("eye", "expected"), [(60.0, []), (59.99, ["face_too_small"]), (200.0, [])])
def test_eye_distance_boundary(eye: float, expected: list[str]) -> None:
    assert reasons(quality_for(eye=eye)) == expected


@pytest.mark.parametrize(
    ("light", "expected"),
    [(50.0, []), (49.9, ["too_dark"]), (220.0, []), (220.1, ["too_bright"])],
)
def test_brightness_boundaries(light: float, expected: list[str]) -> None:
    assert reasons(quality_for(light=light)) == expected


@pytest.mark.parametrize(("step_px", "expected"), [(16.0, []), (17.0, ["too_much_motion"])])
def test_motion_boundary(step_px: float, expected: list[str]) -> None:
    # 1 フレームに step_px 画素動く = 顔幅 256 画素に対し 8fps で step_px / 32 の比 / 秒。
    quality = quality_for(step_px=step_px)
    assert reasons(quality) == expected
    assert quality["segments"][0]["motion"] == pytest.approx(step_px / 32.0)


@pytest.mark.parametrize(("fps", "expected"), [(20.0, []), (19.99, ["low_fps"])])
def test_low_fps_boundary(fps: float, expected: list[str]) -> None:
    assert reasons(quality_for(fps=fps)) == expected


def test_no_face_boundary_is_half_of_the_frames() -> None:
    half = np.array([True] * 4 + [False] * 4)
    assert reasons(quality_for(present=half)) == []
    fewer = np.array([True] * 3 + [False] * 5)
    quality = quality_for(present=fewer)
    segment = quality["segments"][0]
    assert segment["reasons"] == ["no_face"] and segment["usable"] is False
    assert segment["eyeDistancePx"] is None and segment["brightness"] is None and segment["motion"] is None


def test_several_reasons_at_once_and_low_fps_with_no_face() -> None:
    assert reasons(quality_for(eye=10.0, light=10.0, step_px=40.0, fps=10.0)) == [
        "face_too_small",
        "too_dark",
        "too_much_motion",
        "low_fps",
    ]
    assert reasons(quality_for(present=np.zeros(8, dtype=bool), fps=10.0)) == ["no_face", "low_fps"]


def test_motion_is_unknown_with_a_single_detected_frame() -> None:
    quality = build_quality(
        t=np.array([0.0, 0.5]),
        present=np.array([True, False]),
        box=np.array([[0.25, 0.25, 0.5, 0.5]] * 2),
        eye_distance=np.array([100.0, np.nan]),
        brightness=np.array([128.0, np.nan]),
        fps=30.0,
        duration_sec=1.0,
        width=W,
        height=H,
    )
    assert quality["segments"][0]["motion"] is None and quality["segments"][0]["usable"] is True


def test_motion_with_a_degenerate_box_is_unknown() -> None:
    quality = build_quality(
        t=np.array([0.0, 0.1]),
        present=np.array([True, True]),
        box=np.array([[0.5, 0.5, 0.5, 0.5]] * 2),
        eye_distance=np.array([100.0, 100.0]),
        brightness=np.array([128.0, 128.0]),
        fps=30.0,
        duration_sec=1.0,
        width=W,
        height=H,
    )
    assert quality["segments"][0]["motion"] is None


def test_segments_are_one_second_steps_covering_the_whole_duration() -> None:
    quality = quality_for(seconds=3)
    assert [(s["t0"], s["t1"]) for s in quality["segments"]] == [(0.0, 1.0), (1.0, 2.0), (2.0, 3.0)]
    assert segment_count(20.0, 19.96) == 20
    assert segment_count(2.4, 2.3) == 3
    assert segment_count(0.0, 0.0) == 1
    assert segment_count(1.0, 1.2) == 2  # 可変フレームレートで申告より長い


def test_segment_of_a_second_without_frames_is_no_face() -> None:
    quality = build_quality(
        t=np.array([0.0, 0.5, 2.0]),
        present=np.ones(3, dtype=bool),
        box=np.array([[0.25, 0.25, 0.5, 0.5]] * 3),
        eye_distance=np.full(3, 100.0),
        brightness=np.full(3, 128.0),
        fps=30.0,
        duration_sec=3.0,
        width=W,
        height=H,
    )
    assert quality["segments"][1]["reasons"] == ["no_face"]


def test_unusable_ranges_merge_consecutive_seconds_per_reason() -> None:
    def seg(second: int, *reason: str) -> dict:
        return {"t0": float(second), "t1": float(second + 1), "usable": not reason, "reasons": list(reason)}

    quality = {
        "segments": [
            seg(0, "no_face"),
            seg(1, "no_face", "low_fps"),
            seg(2),
            seg(3, "no_face"),
            seg(4, "too_dark"),
            seg(5, "too_dark", "low_fps"),
        ]
    }
    assert unusable_ranges(quality) == [
        ("no_face", 0.0, 2.0),
        ("no_face", 3.0, 4.0),
        ("too_dark", 4.0, 6.0),
        ("low_fps", 1.0, 2.0),
        ("low_fps", 5.0, 6.0),
    ]
    assert unusable_ranges({"segments": [seg(0), seg(1)]}) == []


def test_usable_frame_mask() -> None:
    t = np.arange(30) / 10.0
    present = np.ones(30, dtype=bool)
    present[5] = False
    quality = {"segments": [{"t0": 1.0, "t1": 2.0, "usable": False}, {"t0": 0.0, "t1": 1.0, "usable": True}]}
    mask = usable_frame_mask(t, present, quality)
    assert mask.sum() == 30 - 1 - 10
    assert not mask[5] and not mask[10:20].any()


def test_eye_distance_px_uses_the_pupil_centers() -> None:
    landmarks = np.full((2, 478, 3), np.nan, dtype=np.float32)
    landmarks[0, 468, :2] = (0.25, 0.5)
    landmarks[0, 473, :2] = (0.5, 0.5)
    result = eye_distance_px(landmarks, 400, 300)
    assert result[0] == pytest.approx(100.0) and np.isnan(result[1])
