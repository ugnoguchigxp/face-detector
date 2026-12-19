import numpy as np
import pytest
from support import beat_pulse, synthetic_rgb

from fd_vitals import heart
from fd_vitals.heart import (
    HeartEstimate,
    MethodAnalysis,
    WindowResult,
    analyze_method,
    combine_pulses,
    estimate_heart_rate,
    estimate_hrv,
    evaluate_windows,
    rmssd_from_pulse,
    summarize,
)
from fd_vitals.rppg import bandpass
from fd_vitals.timeline import resample_gapped, uniform_grid

FS = 30.0


def _rgb_grid(seconds: float, *, noise: float = 0.15, seed: int = 0) -> tuple[np.ndarray, np.ndarray]:
    t, rgb = synthetic_rgb(seconds, noise=noise, seed=seed)
    return t, np.stack([rgb, rgb * 1.01, rgb * 0.99], axis=1)


def _gridded(t: np.ndarray, rgb: np.ndarray) -> np.ndarray:
    """欠測のあるフレームごとの RGB を、30Hz の等間隔にする（段階本体と同じ手順）。"""
    grid = uniform_grid(t)
    return np.stack([resample_gapped(grid, t, rgb[:, region]) for region in range(rgb.shape[1])], axis=1)


def _window(t0: float, bpm: float, snr: float, *, used: bool = True) -> WindowResult:
    return WindowResult(t0, t0 + 10.0, bpm, snr, 1.0, used)


def _analysis(windows: list[WindowResult], total: int | None = None) -> MethodAnalysis:
    return MethodAnalysis(np.zeros(10), windows, len(windows) if total is None else total)


def test_heart_rate_from_three_regions_is_72bpm_with_high_confidence() -> None:
    t, rgb = _rgb_grid(30.0)
    estimate = estimate_heart_rate(t, rgb, np.ones(t.size, dtype=bool), 30.0)
    assert estimate.value is not None and abs(estimate.value - 72) <= 2
    assert estimate.confidence is not None and estimate.confidence >= 0.5
    assert estimate.windows_used == estimate.windows_total == 21
    assert estimate.window == (0.0, pytest.approx(29.97, abs=0.05))
    assert estimate.notes == []


def test_noise_only_input_gives_no_heart_rate_and_a_reason() -> None:
    rng = np.random.default_rng(5)
    t = np.arange(900) / FS
    rgb = np.stack([200 + rng.normal(size=900), 150 + rng.normal(size=900), 125 + rng.normal(size=900)], 1)
    estimate = estimate_heart_rate(t, rgb[:, None, :].repeat(3, axis=1), np.ones(900, dtype=bool), 30.0)
    assert estimate.value is None and estimate.confidence is None
    assert estimate.notes and "弱い" in estimate.notes[0]


def test_short_video_gives_no_heart_rate() -> None:
    t, rgb = _rgb_grid(12.0)
    estimate = estimate_heart_rate(t, rgb, np.ones(t.size, dtype=bool), 12.0)
    assert estimate.value is None and "短い" in estimate.notes[0]


def test_windows_that_straddle_a_two_second_gap_are_dropped() -> None:
    t, rgb = _rgb_grid(30.0)
    rgb[360:420] = np.nan  # 12〜14 秒の欠測
    analysis = analyze_method(t, _gridded(t, rgb), np.ones(t.size, dtype=bool), "pos")
    starts = [round(w.t0) for w in analysis.windows]
    assert starts == [0, 1, 2, *range(14, 21)]
    assert analysis.total == 21  # 評価できなかった窓も、窓の位置として数える


def test_a_gap_of_0_3_seconds_does_not_split_windows() -> None:
    t, rgb = _rgb_grid(30.0)
    rgb[360:369] = np.nan  # 0.3 秒の欠測
    analysis = analyze_method(t, _gridded(t, rgb), np.ones(t.size, dtype=bool), "pos")
    assert len(analysis.windows) == 21
    assert all(w.used for w in analysis.windows)


def test_windows_need_80_percent_usable_quality_and_2db_snr() -> None:
    t, rgb = _rgb_grid(30.0)
    usable = np.ones(t.size, dtype=bool)
    usable[: int(12 * FS)] = False  # 先頭 12 秒は品質が使えない
    analysis = analyze_method(t, rgb, usable, "pos")
    used = [round(w.t0) for w in analysis.windows if w.used]
    assert used == list(range(10, 21))  # 窓 10 の使える割合がちょうど 80%
    assert analysis.windows[0].usable_fraction == 0.0 and analysis.windows[9].usable_fraction == 0.7
    estimate = summarize(analysis, 30.0)
    assert estimate.confidence == pytest.approx(11 / 21, abs=0.05)  # 使う窓の割合が掛かる


def test_summarize_requires_three_windows() -> None:
    few = _analysis([_window(0, 70, 8), _window(1, 71, 8)], total=10)
    assert summarize(few, 20.0).value is None
    enough = _analysis([_window(0, 70, 8), _window(1, 72, 8), _window(2, 74, 8)])
    estimate = summarize(enough, 20.0)
    assert estimate.value == 72 and estimate.snr_db == 8
    assert estimate.confidence == pytest.approx(0.75)
    assert estimate.window == (0.0, 12.0)
    assert estimate.usable_ratio == 1.0


def test_summarize_without_any_window_explains_why() -> None:
    estimate = summarize(_analysis([], total=0), 20.0)
    assert estimate.value is None and "続けて" in estimate.notes[0]
    assert estimate.usable_ratio is None
    empty = analyze_method(
        uniform_grid(np.arange(60) / FS), np.full((60, 3, 3), np.nan), np.ones(60, dtype=bool), "pos"
    )
    assert empty.windows == [] and empty.total == 0


def test_big_difference_between_methods_halves_the_confidence(monkeypatch: pytest.MonkeyPatch) -> None:
    windows = {
        "pos": [_window(i, 72, 10) for i in range(5)],
        "chrom": [_window(i, 80, 10) for i in range(5)],
    }
    monkeypatch.setattr(heart, "analyze_method", lambda _g, _r, _u, method, fs=FS: _analysis(windows[method]))
    grid = np.arange(10.0)
    estimate = estimate_heart_rate(grid, np.zeros((10, 3, 3)), np.ones(10, dtype=bool), 20.0)
    assert estimate.value == 72
    assert estimate.confidence == pytest.approx(1.0 / 2)
    assert "手法間の差が大きい" in estimate.notes[0]
    windows["chrom"] = [_window(i, 74, 10) for i in range(5)]
    agreed = estimate_heart_rate(grid, np.zeros((10, 3, 3)), np.ones(10, dtype=bool), 20.0)
    assert agreed.confidence == 1.0 and agreed.notes == []
    windows["chrom"] = []
    alone = estimate_heart_rate(grid, np.zeros((10, 3, 3)), np.ones(10, dtype=bool), 20.0)
    assert alone.value == 72 and alone.notes == []


def test_combine_pulses_weights_regions_and_ignores_dead_ones() -> None:
    a = np.array([1.0, -1.0, 1.0, -1.0])
    b = np.array([np.nan, 2.0, -2.0, 2.0])
    out = combine_pulses([a, b, np.zeros(4), np.full(4, np.nan)], [3.0, 1.0, 1.0, 1.0])
    assert np.isfinite(out).all()
    assert out[0] == pytest.approx(1.0)  # b が欠測の時刻は a だけ
    assert np.isnan(combine_pulses([np.full(3, np.nan)], [1.0])).all()


def test_evaluate_windows_ignores_nan_pulse() -> None:
    assert evaluate_windows(np.arange(5.0), np.full(5, np.nan), np.ones(5, dtype=bool)) == ([], 0)


# 心拍変動


def _intervals(count: int = 90) -> np.ndarray:
    """呼吸性の変動（0.25Hz）とばらつきのある拍の間隔（秒）。"""
    rng = np.random.default_rng(2)
    return 0.82 + 0.04 * np.sin(2 * np.pi * 0.25 * 0.82 * np.arange(count)) + rng.normal(0.0, 0.02, count)


def _rmssd_ms(intervals: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.diff(intervals) ** 2)) * 1000)


def test_rmssd_matches_the_known_intervals_within_10_percent() -> None:
    intervals = _intervals()
    _, pulse = beat_pulse(intervals)
    result = rmssd_from_pulse(bandpass(pulse, (0.7, 3.0), FS), FS, 60 / intervals.mean())
    assert result is not None
    assert result.rmssd_ms == pytest.approx(_rmssd_ms(intervals), rel=0.1)
    assert result.beats == 91


def test_rmssd_drops_intervals_that_are_far_from_the_median() -> None:
    intervals = _intervals()
    intervals[40] = 1.5  # 拍の検出漏れに当たる異常な間隔
    differences = np.delete(np.diff(intervals), [39, 40])  # この間隔を含む 2 つの差は使わない
    expected = float(np.sqrt(np.mean(differences**2)) * 1000)
    result = rmssd_from_pulse(beat_pulse(intervals)[1], FS, 60 / 0.82)
    assert result is not None
    assert result.rmssd_ms == pytest.approx(expected, rel=0.1)


def test_rmssd_needs_a_clean_pulse() -> None:
    assert rmssd_from_pulse(np.zeros(900), FS, 70) is None
    assert rmssd_from_pulse(np.full(900, np.nan), FS, 70) is None
    assert rmssd_from_pulse(np.sin(np.arange(900) / 20), FS, 0) is None
    assert rmssd_from_pulse(np.sin(2 * np.pi * 1.2 * np.arange(60) / FS), FS, 72) is None  # 拍が少なすぎる


def _estimate(confidence: float | None, value: float | None = 72.0) -> HeartEstimate:
    return HeartEstimate(value, confidence, 8.0, 5, 5, (0.0, 10.0), _analysis([]))


def test_hrv_is_withheld_unless_confidence_and_continuous_run_are_enough() -> None:
    _, pulse = beat_pulse(_intervals())
    usable = np.ones(pulse.size, dtype=bool)
    result, notes = estimate_hrv(pulse, usable, _estimate(0.5))
    assert result is None and "信頼度" in notes[0]
    assert estimate_hrv(pulse, usable, _estimate(None, None))[0] is None
    interrupted = usable.copy()
    interrupted[900:1000] = False  # 使える連続区間が 60 秒に届かない
    result, notes = estimate_hrv(pulse[:1800], interrupted[:1800], _estimate(0.9))
    assert result is None and "60" in notes[0]
    result, notes = estimate_hrv(np.zeros(2400), np.ones(2400, dtype=bool), _estimate(0.9))
    assert result is None and "間隔" in notes[0]


def test_hrv_is_computed_from_the_longest_usable_run() -> None:
    intervals = _intervals()
    _, pulse = beat_pulse(intervals)
    result, notes = estimate_hrv(pulse, np.ones(pulse.size, dtype=bool), _estimate(0.9, 60 / 0.82))
    assert notes == [] and result is not None
    assert result.rmssd_ms == pytest.approx(_rmssd_ms(intervals), rel=0.1)
