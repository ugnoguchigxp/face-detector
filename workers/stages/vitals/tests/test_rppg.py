import numpy as np
import pytest
from scipy import signal
from support import synthetic_rgb

from fd_vitals.rppg import (
    bandpass,
    bandpass_sos,
    heart_peak,
    min_filter_length,
    pulse_from_rgb,
    spectral_peak,
)


@pytest.mark.parametrize("method", ["pos", "chrom"])
def test_both_methods_recover_72bpm_from_a_noisy_drifting_signal(method: str) -> None:
    _, rgb = synthetic_rgb(20.0, hz=1.2, noise=0.15, drift=0.03)
    pulse = pulse_from_rgb(rgb, method)
    peak = heart_peak(pulse[100:400])
    assert peak is not None
    assert abs(peak.freq_hz * 60 - 72) <= 2
    assert peak.snr_db > 2


@pytest.mark.parametrize("method", ["pos", "chrom"])
def test_methods_ignore_a_slow_brightness_change(method: str) -> None:
    # 脈が無く、明るさ（全チャンネルが同じ割合）だけがゆっくり変わる入力は、脈波に出ない。
    _, with_pulse = synthetic_rgb(20.0, drift=0.0)
    t = np.arange(with_pulse.shape[0]) / 30.0
    flat = np.array([200.0, 150.0, 125.0]) * (1.0 + 0.2 * np.sin(2 * np.pi * 0.05 * t))[:, None]
    assert np.nanstd(pulse_from_rgb(flat, method)) < 0.1 * np.nanstd(pulse_from_rgb(with_pulse, method))


def test_pulse_is_missing_where_the_rgb_is_missing_and_short_runs_are_skipped() -> None:
    _, rgb = synthetic_rgb(10.0)
    rgb[100:200] = np.nan
    rgb[250:260] = np.nan  # この後ろの 40 点（1.6 秒未満）は短すぎて処理しない
    pulse = pulse_from_rgb(rgb, "pos")
    assert np.isnan(pulse[100:200]).all()
    assert np.isfinite(pulse[:100]).all()
    assert np.isnan(pulse[260:]).all()


def test_constant_rgb_gives_a_zero_pulse_without_errors() -> None:
    pulse = pulse_from_rgb(np.full((120, 3), 100.0), "chrom")
    assert np.allclose(pulse, 0.0)
    assert pulse_from_rgb(np.zeros((120, 3)), "pos").shape == (120,)


def test_bandpass_is_zero_phase_and_refuses_signals_that_are_too_short() -> None:
    sos = bandpass_sos((0.7, 3.0), 30.0)
    t = np.arange(300) / 30.0
    x = np.sin(2 * np.pi * 1.2 * t)
    y = bandpass(x, (0.7, 3.0), 30.0)
    assert np.allclose(y[60:240], x[60:240], atol=0.1)
    assert np.isnan(bandpass(np.ones(min_filter_length(sos) - 1), (0.7, 3.0), 30.0)).all()
    assert np.isnan(bandpass(np.array([1.0] * 50 + [np.nan]), (0.7, 3.0), 30.0)).all()
    # 参考: 長さの下限は sosfiltfilt が実際に受け付ける最短の長さ
    signal.sosfiltfilt(sos, np.random.default_rng(0).normal(size=min_filter_length(sos)))


def test_spectral_peak_snr_separates_a_tone_from_noise() -> None:
    rng = np.random.default_rng(3)
    t = np.arange(300) / 30.0
    tone = bandpass(np.sin(2 * np.pi * 1.5 * t) + 0.3 * rng.normal(size=t.size), (0.7, 3.0), 30.0)
    noise = bandpass(rng.normal(size=t.size), (0.7, 3.0), 30.0)
    peak, floor = heart_peak(tone), heart_peak(noise)
    assert peak is not None and floor is not None
    assert abs(peak.freq_hz - 1.5) < 0.03
    assert peak.snr_db > floor.snr_db + 5


def test_second_harmonic_counts_as_signal() -> None:
    t = np.arange(300) / 30.0
    base = np.sin(2 * np.pi * 1.0 * t)
    plain = heart_peak(bandpass(base, (0.7, 3.0), 30.0))
    with_harmonic = heart_peak(bandpass(base + 0.6 * np.sin(2 * np.pi * 2.0 * t), (0.7, 3.0), 30.0))
    assert plain is not None and with_harmonic is not None
    assert abs(with_harmonic.freq_hz - 1.0) < 0.03
    assert with_harmonic.snr_db > 5


def test_spectral_peak_returns_none_without_a_usable_signal() -> None:
    assert spectral_peak(np.zeros(300), 30.0, (0.7, 3.0), half_width=0.1, segment_sec=10) is None
    assert spectral_peak(np.full(300, np.nan), 30.0, (0.7, 3.0), half_width=0.1, segment_sec=10) is None
    assert spectral_peak(np.zeros(3), 30.0, (0.7, 3.0), half_width=0.1, segment_sec=10) is None
    # 帯域に周波数が 1 つも無い（極端に短い窓）
    assert spectral_peak(np.arange(10.0), 1.0, (0.7, 3.0), half_width=0.1, segment_sec=10) is None


def test_edge_peak_is_rejected_when_a_margin_is_given() -> None:
    t = np.arange(300) / 10.0
    x = np.sin(2 * np.pi * 0.11 * t)
    kwargs = {"half_width": 0.06, "segment_sec": 30}
    assert spectral_peak(x, 10.0, (0.1, 0.5), **kwargs) is not None
    assert spectral_peak(x, 10.0, (0.1, 0.5), edge_margin=0.03, **kwargs) is None
