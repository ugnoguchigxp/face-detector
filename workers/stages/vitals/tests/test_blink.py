import numpy as np
import pytest

from fd_vitals.blink import analyze_blinks, detect_blinks, frame_durations

FS = 30.0


def _closure(
    seconds: float, blinks: list[float], hold: int = 4, long_closure: tuple[float, float] | None = None
):
    """決まった時刻に hold フレーム閉じる瞬目と、任意の長い閉眼を入れた閉眼度。"""
    t = np.arange(round(seconds * FS)) / FS
    values = np.zeros(t.size)
    for start in blinks:
        index = round(start * FS)
        values[index : index + hold] = 1.0
    if long_closure is not None:
        values[(t >= long_closure[0]) & (t < long_closure[1])] = 1.0
    return t, values


def test_five_short_blinks_and_one_long_closure() -> None:
    # 0.133 秒（4 フレーム）の瞬目 5 回と、2 秒の閉眼 1 回（閉眼は瞬目に数えない）
    t, values = _closure(30.0, [2.0, 5.0, 9.5, 15.0, 18.0], long_closure=(22.0, 24.0))
    result = analyze_blinks(t, np.ones(t.size, dtype=bool), values, values)
    assert result.count == 5
    assert result.rate_per_min == pytest.approx(5 / 0.5)
    expected_perclos = (5 * 4 + 60) / FS / 30.0
    assert result.perclos == pytest.approx(expected_perclos)
    assert [round(e[0], 2) for e in result.events] == [2.0, 5.0, 9.5, 15.0, 18.0]
    assert result.face_seconds == pytest.approx(30.0)


def test_rate_is_counted_over_the_time_the_face_was_detected() -> None:
    t, values = _closure(30.0, [2.0, 5.0, 9.5, 15.0])
    present = t < 20.0
    left = np.where(present, values, np.nan)
    result = analyze_blinks(t, present, left, left)
    assert result.count == 4
    assert result.rate_per_min == pytest.approx(4 / (20.0 / 60.0))
    assert result.perclos == pytest.approx(16 / FS / 20.0)


def test_hysteresis_keeps_a_wobbling_closure_as_one_blink() -> None:
    t = np.arange(30) / FS
    closure = np.zeros(30)
    closure[5:10] = [0.6, 0.9, 0.45, 0.8, 0.35]  # 0.5 を下回っても 0.3 までは閉のまま
    assert detect_blinks(t, closure) == [(pytest.approx(5 / FS), pytest.approx(10 / FS))]


def test_too_short_and_too_long_closures_are_not_blinks() -> None:
    t = np.arange(60) / FS
    single_frame = np.zeros(60)
    single_frame[10] = 1.0  # 0.033 秒（検出の下限 0.05 秒に満たない）
    assert detect_blinks(t, single_frame) == []
    half_second = np.zeros(60)
    half_second[10:30] = 1.0  # 0.667 秒
    assert detect_blinks(t, half_second) == []
    boundary = np.zeros(60)
    boundary[10:25] = 1.0  # 0.5 秒ちょうど
    assert len(detect_blinks(t, boundary)) == 1


def test_a_closure_interrupted_by_lost_face_or_the_end_is_not_counted() -> None:
    t = np.arange(40) / FS
    lost = np.zeros(40)
    lost[10:12] = 1.0
    lost[12:20] = np.nan
    ends_closed = np.zeros(40)
    ends_closed[37:] = 1.0
    assert detect_blinks(t, lost) == []
    assert detect_blinks(t, ends_closed) == []


def test_less_than_ten_seconds_of_face_gives_no_values() -> None:
    t, values = _closure(20.0, [2.0, 5.0])
    present = t < 9.0
    result = analyze_blinks(t, present, values, values)
    assert result.count is None and result.rate_per_min is None and result.perclos is None
    assert result.face_seconds == pytest.approx(9.0)


def test_frame_durations_follow_the_actual_spacing() -> None:
    t = np.array([0.0, 0.03, 0.07, 0.10])
    assert frame_durations(t) == pytest.approx([0.03, 0.04, 0.03, 0.03])
    assert frame_durations(np.array([0.0])).tolist() == [0.0]
