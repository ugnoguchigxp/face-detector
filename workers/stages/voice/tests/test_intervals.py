import numpy as np
from helpers import harmonic, silence, speech_result, two_tones

from fd_voice.intervals import (
    Interval,
    choose_intervals,
    detect_by_energy,
    frame_energy_db,
    from_speech_result,
    merge_close,
    total_length,
)


def test_merge_close_joins_overlaps_and_small_gaps_only() -> None:
    items = [Interval(0, 1), Interval(1.2, 2), Interval(2.6, 3), Interval(2.9, 3.5)]
    assert merge_close(items, 0.3) == [Interval(0, 2), Interval(2.6, 3.5)]
    assert merge_close(items, 0.0) == [Interval(0, 1), Interval(1.2, 2), Interval(2.6, 3.5)]
    assert total_length([Interval(0, 1), Interval(2, 4)]) == 3


def test_from_speech_result_uses_utterances_clipped_to_duration() -> None:
    result = speech_result((-1.0, 2.0), (3.0, 9.0), (1.5, 2.5), (12.0, 13.0))
    result["segments"].append({"kind": "speech.word", "t0": 5.0, "t1": 5.5, "label": "a", "data": {}})
    assert from_speech_result(result, 8.0) == [Interval(0.0, 2.5), Interval(3.0, 8.0)]


def test_frame_energy_is_floor_for_silence_and_pads_short_input() -> None:
    assert frame_energy_db(silence(0.5)).max() == -100.0
    assert frame_energy_db(np.ones(10, dtype=np.float32)).shape == (1,)
    tone = frame_energy_db(harmonic(220.0, 0.5))
    assert -20.0 < tone.mean() < 0.0


def test_energy_detection_finds_the_two_tones_and_drops_short_blips() -> None:
    regions = detect_by_energy(two_tones())
    assert len(regions) == 2
    assert abs(regions[0].start - 0.0) < 0.05 and abs(regions[0].end - 2.0) < 0.05
    assert abs(regions[1].start - 3.0) < 0.05 and abs(regions[1].end - 5.0) < 0.05

    blip = np.concatenate([silence(1.0), harmonic(220.0, 0.3), silence(1.0)])
    assert detect_by_energy(blip) == []
    assert detect_by_energy(np.zeros(0, dtype=np.float32)) == []


def test_short_gap_inside_speech_is_merged() -> None:
    audio = np.concatenate([harmonic(220.0, 1.0), silence(0.2), harmonic(220.0, 1.0), silence(1.0)])
    regions = detect_by_energy(audio)
    assert len(regions) == 1
    assert abs(regions[0].end - 2.2) < 0.05


def test_choose_intervals_prefers_speech_result() -> None:
    audio = two_tones()
    used, from_speech = choose_intervals(audio, speech_result((0.5, 4.5)), 5.0)
    assert (used, from_speech) == ([Interval(0.5, 4.5)], True)
    detected, from_speech = choose_intervals(audio, None, 5.0)
    assert from_speech is False and len(detected) == 2
