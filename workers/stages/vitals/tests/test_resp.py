import numpy as np
import pytest
from support import beat_pulse

from fd_vitals.resp import (
    RESP_FS,
    SourceEstimate,
    analyze_source,
    estimate_respiration,
    fuse,
    shoulder_signal,
)
from fd_vitals.rppg import bandpass
from fd_vitals.timeline import uniform_grid

FS = 30.0


def _source(name: str, bpm: float, snr: float) -> SourceEstimate:
    return SourceEstimate(name, bpm, snr, np.zeros(10))


def test_agreeing_sources_are_averaged_with_snr_weights() -> None:
    result = fuse([_source("shoulders", 15.0, 12.0), _source("pulse_amplitude", 16.5, 6.0)])
    assert result.sources == ["shoulders", "pulse_amplitude"]
    assert result.value is not None and 15.0 < result.value < 15.5  # SNR の高い肩に寄る
    assert result.snr_db == 12.0
    assert result.confidence == pytest.approx(0.75)
    assert result.notes == []


def test_disagreeing_sources_fall_back_to_the_shoulders_and_lower_confidence() -> None:
    result = fuse(
        [
            _source("pulse_interval", 30.0, 9.0),
            _source("shoulders", 15.0, 9.0),
            _source("pulse_amplitude", 22.0, 9.0),
        ]
    )
    assert result.sources == ["shoulders"] and result.value == 15.0
    assert result.confidence == pytest.approx(0.5 * 0.6)
    assert "食い違う" in result.notes[0]


def test_disagreeing_pulse_sources_without_shoulders_use_the_strongest() -> None:
    result = fuse([_source("pulse_amplitude", 12.0, 8.0), _source("pulse_interval", 20.0, 5.0)])
    assert result.sources == ["pulse_amplitude"] and result.value == 12.0


def test_two_of_three_agreeing_sources_win_over_the_outlier() -> None:
    result = fuse(
        [
            _source("shoulders", 28.0, 20.0),
            _source("pulse_amplitude", 15.0, 6.0),
            _source("pulse_interval", 16.0, 6.0),
        ]
    )
    assert result.sources == ["pulse_amplitude", "pulse_interval"]
    assert result.value == pytest.approx(15.5)
    assert result.notes == []


def test_single_source_is_used_as_is_and_weak_sources_are_ignored() -> None:
    result = fuse([_source("pulse_interval", 14.0, 4.0), _source("shoulders", 20.0, 2.9)])
    assert result.sources == ["pulse_interval"] and result.value == 14.0
    assert result.notes == []


def test_no_usable_source_gives_none_with_a_reason() -> None:
    for estimates in ([], [_source("shoulders", 15.0, 1.0)]):
        result = fuse(estimates)
        assert result.value is None and result.confidence is None and result.sources == []
        assert "使える呼吸の信号がない" in result.notes[0]


def test_analyze_source_finds_the_rate_and_requires_enough_signal() -> None:
    t = np.arange(int(30 * RESP_FS)) / RESP_FS
    tone = 2.3 + 0.01 * np.sin(2 * np.pi * 0.25 * t)  # 大きな基準値の上の微小な振動
    found = analyze_source("shoulders", tone)
    assert found is not None and found.bpm == pytest.approx(15.0, abs=0.5) and found.snr_db > 10
    assert analyze_source("shoulders", tone[: int(10 * RESP_FS)]) is None  # 15 秒未満
    assert analyze_source("shoulders", tone, min_sec=40.0) is None
    assert analyze_source("shoulders", np.full(300, np.nan)) is None
    assert analyze_source("shoulders", np.full(300, 2.0)) is None  # 変化がない


def test_shoulder_signal_is_normalised_and_needs_visibility_and_a_face_box() -> None:
    t = np.arange(300) / FS
    grid = uniform_grid(t, RESP_FS)
    shoulders = np.zeros((300, 2, 3), dtype=np.float32)
    shoulders[:, :, 1] = 0.9
    shoulders[:, :, 2] = 0.99
    box = np.tile(np.array([0.3, 0.2, 0.7, 0.6], dtype=np.float32), (300, 1))  # 高さ 0.4
    assert np.allclose(shoulder_signal(grid, t, shoulders, box), 0.9 / 0.4, atol=1e-5)
    assert np.isnan(shoulder_signal(grid, t, shoulders, np.full((300, 4), np.nan))).all()
    shoulders[:, 0, 2] = 0.1  # 片方の肩が見えていない
    assert np.isnan(shoulder_signal(grid, t, shoulders, box)).all()


def _inputs(seconds: float):
    t = np.arange(round(seconds * FS)) / FS
    return {
        "t": t,
        "shoulders": np.zeros((t.size, 2, 3), dtype=np.float32),
        "box": np.zeros((t.size, 4), dtype=np.float32),
        "pulse_grid": t,
    }


def _modulated_pulse(seconds: float) -> np.ndarray:
    """呼吸（0.25Hz）で拍の間隔と振幅が変わる脈波。"""
    clock, beats = 0.5, []
    while clock < seconds:
        beats.append(clock)
        clock += 0.8 + 0.06 * np.sin(2 * np.pi * 0.25 * clock)
    beats_arr = np.array(beats)
    heights = 1.0 + 0.4 * np.sin(2 * np.pi * 0.25 * beats_arr)
    intervals = np.diff(beats_arr)
    _, pulse = beat_pulse(intervals, sigma=0.06, heights=heights)
    n = round(seconds * FS)
    return bandpass(pulse[:n], (0.7, 3.0), FS)


def test_pulse_amplitude_and_interval_agree_on_the_breathing_rate() -> None:
    pulse = _modulated_pulse(70.0)
    inputs = _inputs(70.0)
    pulse = pulse[: inputs["t"].size]
    result = estimate_respiration(
        duration_sec=70.0, pulse=pulse, heart_bpm=73.0, pulse_usable=np.ones(pulse.size, dtype=bool), **inputs
    )
    assert result.value == pytest.approx(15.0, abs=1.0)
    assert result.sources == ["pulse_amplitude", "pulse_interval"]
    assert result.wave is not None and result.grid is not None and result.wave.shape == result.grid.shape


def test_pulse_interval_is_skipped_without_a_heart_rate() -> None:
    pulse = _modulated_pulse(70.0)
    inputs = _inputs(70.0)
    pulse = pulse[: inputs["t"].size]
    result = estimate_respiration(
        duration_sec=70.0, pulse=pulse, heart_bpm=None, pulse_usable=np.ones(pulse.size, dtype=bool), **inputs
    )
    assert "pulse_interval" not in [e.name for e in result.estimates]
    assert result.sources == ["pulse_amplitude"]


def test_unusable_quality_removes_the_pulse_sources() -> None:
    pulse = _modulated_pulse(70.0)
    inputs = _inputs(70.0)
    pulse = pulse[: inputs["t"].size]
    result = estimate_respiration(
        duration_sec=70.0,
        pulse=pulse,
        heart_bpm=73.0,
        pulse_usable=np.zeros(pulse.size, dtype=bool),
        **inputs,
    )
    assert result.value is None and result.estimates == []


def test_pulse_signals_with_gaps_or_no_beats_give_no_estimate() -> None:
    inputs = _inputs(70.0)
    pulse = np.sin(2 * np.pi * 1.2 * inputs["t"])  # 振幅も間隔も変動しない拍
    broken = pulse.copy()
    broken[300:1500] = np.nan  # 連続区間が 30 秒に満たない
    usable = np.ones(pulse.size, dtype=bool)
    result = estimate_respiration(
        duration_sec=70.0, pulse=broken, heart_bpm=72.0, pulse_usable=usable, **inputs
    )
    assert result.value is None
    flat = np.full(pulse.size, 0.0)
    flat[::36] = 1.0  # 拍が少なすぎて間隔の系列にならない
    result = estimate_respiration(duration_sec=70.0, pulse=flat, heart_bpm=2.0, pulse_usable=usable, **inputs)
    assert "pulse_interval" not in [e.name for e in result.estimates]


def test_short_video_gives_no_respiration() -> None:
    inputs = _inputs(10.0)
    result = estimate_respiration(
        duration_sec=10.0,
        pulse=np.zeros(inputs["t"].size),
        heart_bpm=None,
        pulse_usable=np.ones(inputs["t"].size, dtype=bool),
        **inputs,
    )
    assert result.value is None and result.wave is None and "短い" in result.notes[0]
