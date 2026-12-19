import numpy as np
import pytest
from fd_common.video import Frame
from support import ScriptedFace, ScriptedPose, box

from fd_prepare.scan import clipped_box, face_brightness, next_timestamp_ms, scan_video
from fd_prepare.types import RawFace


def face_at(cx: float, cy: float = 0.5, half: float = 0.1) -> RawFace:
    landmarks = np.full((478, 3), 0.0, dtype=np.float32)
    landmarks[:, 0] = np.linspace(cx - half, cx + half, 478)
    landmarks[:, 1] = np.linspace(cy - half, cy + half, 478)
    return RawFace(landmarks, np.zeros(52, dtype=np.float32), ("a",) * 52, np.eye(4, dtype=np.float32))


def frames(times: list[float], size: int = 20) -> list[Frame]:
    return [Frame(i, t, np.full((size, size, 3), 100, dtype=np.uint8)) for i, t in enumerate(times)]


def test_next_timestamp_is_strictly_increasing_even_when_rounding_repeats() -> None:
    assert next_timestamp_ms(0.0, -1) == 0
    assert next_timestamp_ms(0.0333, 0) == 33
    assert next_timestamp_ms(0.0004, 5) == 6  # 丸めた結果が前と同じか小さいなら +1
    assert next_timestamp_ms(0.0306, 31) == 32


def test_clipped_box_stays_inside_the_image() -> None:
    landmarks = np.zeros((478, 3), dtype=np.float32)
    landmarks[0, :2] = (-0.2, 0.3)
    landmarks[1, :2] = (1.4, 0.6)
    assert clipped_box(landmarks).tolist() == pytest.approx([0.0, 0.0, 1.0, 0.6])


def test_face_brightness_is_the_mean_luminance_of_the_box() -> None:
    image = np.zeros((100, 100, 3), dtype=np.uint8)
    image[:, 50:] = (200, 100, 0)
    assert face_brightness(image, box(0.0, 0.0, 0.4, 1.0)) == pytest.approx(0.0)
    assert face_brightness(image, box(0.6, 0.0, 1.0, 1.0)) == pytest.approx(
        0.299 * 200 + 0.587 * 100, abs=0.01
    )
    assert face_brightness(image, box(0.5, 0.5, 0.5, 0.5)) == pytest.approx(
        0.299 * 200 + 0.587 * 100, abs=0.01
    )
    assert np.isnan(face_brightness(image, box(1.0, 1.0, 1.0, 1.0)))


def test_scan_gives_each_detector_monotonic_timestamps_and_keeps_all_faces() -> None:
    face = ScriptedFace([[face_at(0.3), face_at(0.7)], [], [face_at(0.3)]])
    pose = ScriptedPose([[np.zeros((2, 3), dtype=np.float32)], [], []])
    scan = scan_video(frames([0.0, 0.0002, 0.0004]), face, pose, total_frames=3, check_ambiguous=False)
    assert face.timestamps == [0, 1, 2] and pose.timestamps == [0, 1, 2]
    assert [len(f.faces) for f in scan.frames] == [2, 0, 1]
    assert scan.face_count_max == 2 and scan.aborted is False
    assert scan.t.tolist() == [0.0, 0.0002, 0.0004]
    assert scan.frames[0].boxes.shape == (2, 4) and scan.frames[1].boxes.shape == (0, 4)
    assert scan.frames[0].brightness.tolist() == pytest.approx([100.0, 100.0], abs=0.1)
    assert len(scan.frames[0].poses) == 1


def test_scan_stops_early_when_two_faces_are_common_and_there_is_no_hint() -> None:
    both = [face_at(0.3), face_at(0.7)]
    scan = scan_video(
        frames([i / 10 for i in range(100)]),
        ScriptedFace([both] * 100),
        ScriptedPose(),
        total_frames=100,
        check_ambiguous=True,
    )
    assert scan.aborted is True and len(scan.frames) == 6
    full = scan_video(
        frames([i / 10 for i in range(100)]),
        ScriptedFace([both] * 100),
        ScriptedPose(),
        total_frames=100,
        check_ambiguous=False,
    )
    assert len(full.frames) == 100 and full.aborted is False


def test_scan_reports_progress_about_once_a_second() -> None:
    ticks = iter([0.0, 0.1, 1.2, 1.3, 2.5, 2.6, 2.7, 2.8])
    reported: list[float] = []
    scan_video(
        frames([i / 10 for i in range(4)]),
        ScriptedFace([[]] * 4),
        ScriptedPose(),
        total_frames=4,
        check_ambiguous=False,
        progress=reported.append,
        clock=lambda: next(ticks),
    )
    assert reported == [0.5, 0.75]
