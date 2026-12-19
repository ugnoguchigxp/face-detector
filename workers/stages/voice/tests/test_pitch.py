import numpy as np
import pytest
from helpers import harmonic, silence, two_tones

from fd_voice import pitch
from fd_voice.intervals import Interval


def test_pyin_tracks_the_two_tones_within_three_percent() -> None:
    track = pitch.estimate_f0(two_tones(), [Interval(0.0, 2.0), Interval(3.0, 5.0)])
    voiced = np.isfinite(track.f0)
    assert voiced.sum() > 300
    truth = np.where(track.t < 2.5, 220.0, 330.0)
    ratio = track.f0[voiced] / truth[voiced]
    inside = np.abs(ratio - 1.0) <= 0.03
    assert inside.mean() >= 0.95
    assert track.t[0] == pytest.approx(0.0)
    assert track.t[-1] > 4.9


def test_estimate_skips_too_short_chunks_and_empty_input() -> None:
    empty = pitch.estimate_f0(two_tones(), [Interval(0.0, 0.01)])
    assert empty.t.shape == (0,) and empty.f0.shape == (0,)
    assert pitch.estimate_f0(two_tones(), []).f0.shape == (0,)


def test_octave_errors_are_removed() -> None:
    f0 = np.array([200.0] * 20 + [400.0, 100.0, np.nan, 199.0, 205.0, 401.0])
    cleaned, removed = pitch.remove_octave_errors(f0)
    assert removed == 3
    assert np.isnan(cleaned[[20, 21, 22, 25]]).all()
    assert np.isfinite(cleaned[[0, 23, 24]]).all()
    nothing, count = pitch.remove_octave_errors(np.full(5, np.nan))
    assert count == 0 and np.isnan(nothing).all()


def test_summarize_uses_median_and_semitone_sd() -> None:
    f0 = np.array([220.0] * 70 + [330.0] * 30 + [np.nan] * 10)
    stats = pitch.summarize(f0)
    assert stats is not None
    assert stats.median_hz == 220.0
    assert stats.voiced_frames == 100
    expected = float(np.std(np.array([0.0] * 70 + [12 * np.log2(1.5)] * 30)))
    assert stats.sd_semitones == pytest.approx(expected)
    assert pitch.summarize(np.full(99, 200.0)) is None


def test_sd_is_independent_of_the_voice_pitch() -> None:
    base = np.array([1.0] * 60 + [1.2] * 60)
    low = pitch.summarize(base * 100.0)
    high = pitch.summarize(base * 300.0)
    assert low is not None and high is not None
    assert low.sd_semitones == pytest.approx(high.sd_semitones)


def test_end_to_end_balanced_tones_give_plausible_summary() -> None:
    track = pitch.estimate_f0(two_tones(), [Interval(0.0, 2.0), Interval(3.0, 5.0)])
    cleaned, _ = pitch.remove_octave_errors(track.f0)
    stats = pitch.summarize(cleaned)
    assert stats is not None
    # 2 つの高さの有声フレーム数がほぼ同じなので、中央値はどちらかの音か、その間になる。
    assert 220.0 * 0.97 <= stats.median_hz <= 330.0 * 1.03
    assert 2.5 <= stats.sd_semitones <= 5.5


def test_series_grid_is_at_most_30hz_and_20000_points() -> None:
    assert len(pitch.series_grid(10.0)) == 300
    assert len(pitch.series_grid(2000.0)) <= 20000
    assert pitch.series_grid(2000.0)[1] >= 0.1


def test_resample_track_marks_gaps_and_nan_as_none() -> None:
    t = np.array([1.00, 1.01, 1.02, 3.00, 3.01])
    values = np.array([100.0, np.nan, 102.0, 200.0, 201.0])
    grid = np.array([0.0, 1.0, 1.01, 1.02, 2.0, 3.005])
    out = pitch.resample_track(t, values, grid)
    assert out[0] is None
    assert out[1] == 100.0
    assert out[2] is None
    assert out[3] == 102.0
    assert out[4] is None
    assert out[5] in (200.0, 201.0)
    assert pitch.resample_track(np.zeros(0), np.zeros(0), grid) == [None] * 6


def test_silence_chunk_gives_no_voiced_frames() -> None:
    track = pitch.estimate_f0(silence(2.0), [Interval(0.0, 2.0)])
    assert not np.isfinite(track.f0).any()
    assert pitch.summarize(track.f0) is None
    assert harmonic(220.0, 0.1).shape[0] == 1600
