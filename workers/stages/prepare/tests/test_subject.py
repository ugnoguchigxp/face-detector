import numpy as np
import pytest
from fd_common import StageSkip
from support import box, boxes

from fd_prepare.subject import box_iou, select_subject

A = box(0.1, 0.1, 0.3, 0.4)
B = box(0.6, 0.1, 0.8, 0.4)


def times(n: int) -> np.ndarray:
    return np.arange(n) / 10.0


def reason(error: pytest.ExceptionInfo[StageSkip]) -> str:
    return error.value.reason


def test_iou() -> None:
    assert box_iou(A, A) == pytest.approx(1.0)
    assert box_iou(A, B) == 0.0
    assert box_iou(box(0, 0, 1, 1), box(0, 0, 0.5, 1)) == pytest.approx(0.5)
    assert box_iou(box(0, 0, 0, 0), box(0, 0, 0, 0)) == 0.0


def test_no_face_at_all_skips() -> None:
    with pytest.raises(StageSkip) as error:
        select_subject([boxes()] * 10, times(10), None)
    assert reason(error) == "no_face"


def test_single_face_without_hint_is_the_subject() -> None:
    result = select_subject([boxes(A)] * 20, times(20), None)
    assert result.tolist() == [0] * 20


def test_recovers_only_within_one_second() -> None:
    frames = [boxes(A)] * 100
    for i in list(range(30, 40)) + list(range(50, 80)):  # 1 秒の見失い、3 秒の見失い
        frames[i] = boxes()
    result = select_subject(frames, times(100), None)
    assert (result[30:40] == -1).all() and (result[50:80] == -1).all()
    assert (result[:30] == 0).all() and (result[40:50] == 0).all() and (result[80:] == -1).all()


def test_does_not_switch_to_a_different_face_after_losing_the_subject() -> None:
    frames = [boxes(A)] * 50 + [boxes()] * 20 + [boxes(B)] * 30
    result = select_subject(frames, times(100), None)
    assert (result[:50] == 0).all()
    assert (result[50:] == -1).all()


def test_blip_elsewhere_does_not_become_the_subject() -> None:
    frames = [boxes(B)] + [boxes()] * 4 + [boxes(A)] * 95
    result = select_subject(frames, times(100), None)
    assert result[0] == -1
    assert (result[5:] == 0).all()


def test_two_faces_over_five_percent_is_ambiguous() -> None:
    frames = [boxes(A)] * 100
    for i in range(6):
        frames[i] = boxes(A, B)
    with pytest.raises(StageSkip) as error:
        select_subject(frames, times(100), None)
    assert reason(error) == "subject_ambiguous"
    assert "対象者を画面上で指定してください" in error.value.message


def test_two_faces_up_to_five_percent_follows_the_continuing_face() -> None:
    frames = [boxes(A)] * 100
    for i in range(5):
        frames[40 + i] = boxes(B, A)  # 順番が入れ替わっても A を追う
    result = select_subject(frames, times(100), None)
    assert result[:40].tolist() == [0] * 40
    assert result[40:45].tolist() == [1] * 5
    assert result[45:].tolist() == [0] * 55


def test_hint_picks_the_face_containing_the_point_and_tracks_both_directions() -> None:
    frames = [boxes(A, B)] * 100
    hint = {"t": 5.0, "x": 0.7, "y": 0.2}
    result = select_subject(frames, times(100), hint)
    assert result.tolist() == [1] * 100


def test_hint_with_overlapping_faces_is_ambiguous() -> None:
    wide = box(0.0, 0.0, 0.6, 0.6)
    small = box(0.3, 0.3, 0.5, 0.5)
    frames = [boxes(wide, small)] * 10
    for x, y in [(0.42, 0.42), (0.1, 0.1)]:
        with pytest.raises(StageSkip, match="顔が重なって"):
            select_subject(frames, times(10), {"t": 0.0, "x": x, "y": y})


@pytest.mark.parametrize("seed", [0.0, 11.4])
def test_same_box_after_ten_seconds_is_not_the_same_track(seed: float) -> None:
    frames = [boxes(A)] * 10 + [boxes()] * 100 + [boxes(A)] * 10
    found = select_subject(frames, times(120), {"t": seed, "x": 0.2, "y": 0.2})
    assert (found >= 0).sum() == 10
    assert found[round(seed * 10)] == 0


def test_crossing_faces_stop_tracking() -> None:
    frames = [boxes(A)] * 10 + [boxes(A, A)] + [boxes(A)] * 10
    result = select_subject(frames, times(21), {"t": 0.0, "x": 0.2, "y": 0.2})
    assert (result[10:] == -1).all()


def test_hint_searches_within_one_second_when_nearest_frame_has_no_such_face() -> None:
    frames = [boxes(A)] * 100
    frames[50] = boxes()
    frames[49] = boxes()
    result = select_subject(frames, times(100), {"t": 5.0, "x": 0.2, "y": 0.2})
    assert result[48] == 0 and result[50] == -1 and result[51] == 0


def test_hint_finds_nothing_is_ambiguous() -> None:
    frames = [boxes(A)] * 100
    with pytest.raises(StageSkip) as error:
        select_subject(frames, times(100), {"t": 5.0, "x": 0.9, "y": 0.9})
    assert reason(error) == "subject_ambiguous"
    # 点を含む顔が、前後 1 秒より外にしか無い。
    frames = [boxes()] * 100
    frames[10] = boxes(A)
    with pytest.raises(StageSkip) as error:
        select_subject(frames, times(100), {"t": 5.0, "x": 0.2, "y": 0.2})
    assert reason(error) == "subject_ambiguous"
