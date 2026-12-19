import pytest

from fd_voice.intervals import Interval
from fd_voice.pauses import pause_ratio


def test_two_utterances_with_one_second_gap() -> None:
    ratio, span = pause_ratio([Interval(0, 2), Interval(3, 5)])
    assert ratio == pytest.approx(0.2)
    assert span == Interval(0, 5)


def test_gaps_shorter_than_point_two_seconds_count_as_speech() -> None:
    ratio, _ = pause_ratio([Interval(0, 2), Interval(2.1, 4), Interval(5, 6)])
    assert ratio == pytest.approx(1 / 6)


def test_single_utterance_has_no_pause() -> None:
    assert pause_ratio([Interval(1, 4)])[0] == 0.0


def test_empty_input_is_an_error() -> None:
    with pytest.raises(ValueError):
        pause_ratio([])
    with pytest.raises(ValueError):
        pause_ratio([Interval(1, 1)])
