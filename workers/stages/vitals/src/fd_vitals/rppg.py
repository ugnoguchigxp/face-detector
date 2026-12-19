"""rPPG（顔の色から脈波を作る）: POS と CHROM、帯域通過、スペクトルのピークと SNR。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from scipy import signal

from fd_vitals.timeline import FS, finite_runs

HEART_BAND = (0.7, 3.0)
"""42〜180 bpm。"""
POS_WINDOW_SEC = 1.6
SNR_CAP_DB = 40.0


def _overlap_add(rgb: np.ndarray, window: int, project) -> np.ndarray:
    """窓ごとに色の変化を脈波に射影し、平均を引いて重ね合わせる。"""
    length = rgb.shape[0]
    out = np.zeros(length)
    if length < window:
        return np.full(length, np.nan)
    windows = sliding_window_view(rgb, window, axis=0)  # [W, 3, L]
    means = windows.mean(axis=2, keepdims=True)
    normalized = windows / np.where(means > 0, means, np.nan)
    pulse = project(normalized)  # [W, L]
    pulse = np.nan_to_num(pulse - pulse.mean(axis=1, keepdims=True))
    for k in range(pulse.shape[0]):
        out[k : k + window] += pulse[k]
    return out


def _ratio(numerator: np.ndarray, denominator: np.ndarray) -> np.ndarray:
    """窓ごとの標準偏差の比。分母が 0 なら 0（片方の成分だけを使う）。"""
    safe = np.where(denominator > 0, denominator, 1.0)
    return np.where(denominator > 0, numerator / safe, 0.0)


def _pos(normalized: np.ndarray) -> np.ndarray:
    s0 = normalized[:, 1] - normalized[:, 2]
    s1 = -2.0 * normalized[:, 0] + normalized[:, 1] + normalized[:, 2]
    return s0 + _ratio(s0.std(axis=1), s1.std(axis=1))[:, None] * s1


def _chrom(normalized: np.ndarray) -> np.ndarray:
    r, g, b = normalized[:, 0], normalized[:, 1], normalized[:, 2]
    xs = 3.0 * r - 2.0 * g
    ys = 1.5 * r + g - 1.5 * b
    return xs - _ratio(xs.std(axis=1), ys.std(axis=1))[:, None] * ys


METHODS = {"pos": _pos, "chrom": _chrom}


def bandpass_sos(band: tuple[float, float], fs: float, order: int = 4) -> np.ndarray:
    return signal.butter(order, band, btype="bandpass", fs=fs, output="sos")


def min_filter_length(sos: np.ndarray) -> int:
    """sosfiltfilt が受け付ける最短の長さ（既定の padlen より長い必要がある）。"""
    padlen = 3 * (2 * sos.shape[0] + 1 - min(int((sos[:, 2] == 0).sum()), int((sos[:, 5] == 0).sum())))
    return padlen + 1


def bandpass(x: np.ndarray, band: tuple[float, float], fs: float) -> np.ndarray:
    """ゼロ位相の 4 次バターワース帯域通過。短すぎて掛けられない場合は NaN の列を返す。"""
    sos = bandpass_sos(band, fs)
    if x.shape[0] < min_filter_length(sos) or not np.all(np.isfinite(x)):
        return np.full(x.shape[0], np.nan)
    return signal.sosfiltfilt(sos, x)


def pulse_from_rgb(rgb: np.ndarray, method: str = "pos", fs: float = FS) -> np.ndarray:
    """等間隔の RGB（[M, 3]、欠測は NaN）から脈波（M 点）を作る。欠測をまたがず、連続区間ごとに処理する。"""
    project = METHODS[method]
    window = round(POS_WINDOW_SEC * fs)
    out = np.full(rgb.shape[0], np.nan)
    for start, stop in finite_runs(rgb):
        if stop - start < window:
            continue
        raw = _overlap_add(rgb[start:stop], window, project)
        out[start:stop] = bandpass(raw, HEART_BAND, fs)
    return out


@dataclass(frozen=True)
class Peak:
    freq_hz: float
    snr_db: float


def spectral_peak(
    x: np.ndarray,
    fs: float,
    band: tuple[float, float],
    *,
    half_width: float,
    segment_sec: float,
    nfft: int = 4096,
    edge_margin: float = 0.0,
) -> Peak | None:
    """Welch 法のスペクトルのピークと SNR。

    SNR = ピークと第 2 高調波の周辺（±half_width）の電力 ÷ 帯域内の残りの電力（dB）。
    信号が一定（電力が 0）のとき、またはピークが帯域の端（edge_margin 以内）にあるとき（帯域の外の
    ゆっくりした変動の漏れとみなす）は None。
    """
    if x.shape[0] < 8 or not np.all(np.isfinite(x)):
        return None
    nperseg = min(x.shape[0], round(segment_sec * fs))
    freqs, power = signal.welch(
        x, fs=fs, nperseg=nperseg, noverlap=nperseg // 2, nfft=max(nfft, nperseg), detrend="constant"
    )
    inband = (freqs >= band[0]) & (freqs <= band[1])
    if not inband.any() or float(power[inband].max()) <= 1e-30:
        return None
    peak = float(freqs[inband][np.argmax(power[inband])])
    if peak < band[0] + edge_margin or peak > band[1] - edge_margin:
        return None
    near = (np.abs(freqs - peak) <= half_width) | (np.abs(freqs - 2.0 * peak) <= half_width)
    signal_power = float(power[inband & near].sum())
    noise_power = float(power[inband & ~near].sum())
    ratio = signal_power / max(noise_power, signal_power * 1e-4)
    return Peak(peak, float(min(10.0 * np.log10(ratio), SNR_CAP_DB)))


def heart_peak(x: np.ndarray, fs: float = FS) -> Peak | None:
    """10 秒の脈波の窓から、心拍のピーク（Hz）と SNR。窓の全体を 1 つの区間として Welch 法を当てる。"""
    return spectral_peak(x, fs, HEART_BAND, half_width=0.1, segment_sec=10.0)
