"""心拍: 窓ごとの推定、全体の値と信頼度、手法間の比較、心拍変動（実験的）。"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy import interpolate, signal

from fd_vitals.rppg import heart_peak, pulse_from_rgb
from fd_vitals.timeline import FS, longest_run

WINDOW_SEC = 10.0
STEP_SEC = 1.0
MIN_SNR_DB = 2.0
MIN_USABLE_FRACTION = 0.8
MIN_WINDOWS = 3
MIN_DURATION_SEC = 15.0
METHOD_DISAGREEMENT_BPM = 5.0

HRV_MIN_CONFIDENCE = 0.6
HRV_MIN_RUN_SEC = 60.0
HRV_FS = 250.0
HRV_INTERVAL_TOLERANCE = 0.3
HRV_MIN_PAIRS = 10


@dataclass(frozen=True)
class WindowResult:
    t0: float
    t1: float
    bpm: float | None
    snr_db: float | None
    usable_fraction: float
    used: bool


@dataclass(frozen=True)
class MethodAnalysis:
    pulse: np.ndarray
    """3 領域を合成した脈波（grid と同じ長さ。欠測は NaN）。"""
    windows: list[WindowResult]
    total: int
    """窓を置ける位置の数（欠測や品質で評価できなかったものを含む）。"""


@dataclass
class HeartEstimate:
    value: float | None
    confidence: float | None
    snr_db: float | None
    windows_used: int
    windows_total: int
    window: tuple[float, float] | None
    analysis: MethodAnalysis
    notes: list[str] = field(default_factory=list)

    @property
    def usable_ratio(self) -> float | None:
        return self.windows_used / self.windows_total if self.windows_total else None


def evaluate_windows(
    grid: np.ndarray, pulse: np.ndarray, usable: np.ndarray, fs: float = FS
) -> tuple[list[WindowResult], int]:
    """脈波に 10 秒の窓を 1 秒ずつずらして当て、窓ごとのピーク（bpm）と SNR を求める。

    欠測をまたぐ窓は評価しない（窓が分かれる）。窓の位置は、脈波がある範囲の先頭から数える。
    """
    finite = np.flatnonzero(np.isfinite(pulse))
    if finite.size == 0:
        return [], 0
    size, step = round(WINDOW_SEC * fs), round(STEP_SEC * fs)
    first, last = int(finite[0]), int(finite[-1]) + 1
    results: list[WindowResult] = []
    total = 0
    for start in range(first, last - size + 1, step):
        total += 1
        chunk = pulse[start : start + size]
        if not np.all(np.isfinite(chunk)):
            continue
        peak = heart_peak(chunk, fs)
        fraction = float(usable[start : start + size].mean())
        bpm = snr = None
        used = False
        if peak is not None:
            bpm, snr = peak.freq_hz * 60.0, peak.snr_db
            used = snr >= MIN_SNR_DB and fraction >= MIN_USABLE_FRACTION
        results.append(
            WindowResult(float(grid[start]), float(grid[start + size - 1]), bpm, snr, fraction, used)
        )
    return results, total


def combine_pulses(pulses: list[np.ndarray], weights: list[float]) -> np.ndarray:
    """領域ごとの脈波を、標準化したうえで重み付きで合成する。どの領域も欠測の時刻は NaN。"""
    length = pulses[0].shape[0]
    total = np.zeros(length)
    weight_sum = np.zeros(length)
    for pulse, weight in zip(pulses, weights, strict=True):
        finite = np.isfinite(pulse)
        if not finite.any() or weight <= 0:
            continue
        spread = float(np.std(pulse[finite]))
        if spread <= 0:
            continue
        total[finite] += weight * (pulse[finite] - float(np.mean(pulse[finite]))) / spread
        weight_sum[finite] += weight
    return np.where(weight_sum > 0, total / np.where(weight_sum > 0, weight_sum, 1.0), np.nan)


def analyze_method(
    grid: np.ndarray, rgb: np.ndarray, usable: np.ndarray, method: str, fs: float = FS
) -> MethodAnalysis:
    """領域ごとの脈波を SNR で重み付けして合成し、窓を評価する。rgb は [M, 領域数, 3]（欠測は NaN）。"""
    pulses = [pulse_from_rgb(rgb[:, region], method, fs) for region in range(rgb.shape[1])]
    weights: list[float] = []
    for pulse in pulses:
        windows, _ = evaluate_windows(grid, pulse, np.ones_like(pulse, dtype=bool), fs)
        snrs = [w.snr_db for w in windows if w.snr_db is not None]
        weights.append(10.0 ** (float(np.median(snrs)) / 10.0) if snrs else 0.0)
    if not any(weights):
        weights = [1.0] * len(pulses)
    combined = combine_pulses(pulses, weights)
    windows, total = evaluate_windows(grid, combined, usable, fs)
    return MethodAnalysis(pulse=combined, windows=windows, total=total)


def summarize(analysis: MethodAnalysis, duration_sec: float) -> HeartEstimate:
    """窓ごとの結果から、全体の値（使う窓の中央値）と信頼度を求める。足りなければ value は None。"""
    used = [w for w in analysis.windows if w.used]
    estimate = HeartEstimate(
        value=None,
        confidence=None,
        snr_db=None,
        windows_used=len(used),
        windows_total=analysis.total,
        window=None,
        analysis=analysis,
    )
    if duration_sec < MIN_DURATION_SEC:
        estimate.notes.append(f"動画が短いため（{MIN_DURATION_SEC:.0f} 秒未満）心拍は推定しません。")
        return estimate
    if analysis.total == 0:
        estimate.notes.append(
            f"{WINDOW_SEC:.0f} 秒以上続けて肌の領域を取り出せた区間がないため、心拍は推定しません。"
        )
        return estimate
    if len(used) < MIN_WINDOWS:
        estimate.notes.append(
            f"脈の信号が弱いか、品質の足りない区間が多いため、心拍は推定しません（使える窓 {len(used)} 個、"
            f"必要 {MIN_WINDOWS} 個）。"
        )
        return estimate
    snr = float(np.median([w.snr_db for w in used]))
    estimate.value = float(np.median([w.bpm for w in used]))
    estimate.snr_db = snr
    estimate.confidence = float(np.clip((snr - MIN_SNR_DB) / 8.0, 0.0, 1.0) * len(used) / analysis.total)
    estimate.window = (min(w.t0 for w in used), max(w.t1 for w in used))
    return estimate


def estimate_heart_rate(
    grid: np.ndarray, rgb: np.ndarray, usable: np.ndarray, duration_sec: float, fs: float = FS
) -> HeartEstimate:
    """POS で心拍を求め、CHROM と比べる。手法間の差が 5bpm を超えたら信頼度を半分にして注記する。"""
    estimate = summarize(analyze_method(grid, rgb, usable, "pos", fs), duration_sec)
    if estimate.value is None:
        return estimate
    other = summarize(analyze_method(grid, rgb, usable, "chrom", fs), duration_sec)
    if other.value is not None and abs(other.value - estimate.value) > METHOD_DISAGREEMENT_BPM:
        estimate.notes.append(
            f"手法間の差が大きい（POS {estimate.value:.1f}bpm、CHROM {other.value:.1f}bpm）。"
        )
        estimate.confidence = (estimate.confidence or 0.0) / 2.0
    return estimate


# 心拍変動（実験的）


@dataclass(frozen=True)
class HrvResult:
    rmssd_ms: float
    beats: int


def detect_beats(pulse: np.ndarray, fs: float, heart_rate_bpm: float) -> np.ndarray | None:
    """連続した脈波（欠測なし）の拍の時刻（秒、先頭を 0 とする）。見つからなければ None。

    3 次スプラインで 250Hz に補間してピークを検出する（最小間隔 = 推定心拍の周期の 0.6 倍）。
    """
    if pulse.shape[0] < 4 or not np.all(np.isfinite(pulse)) or heart_rate_bpm <= 0:
        return None
    times = np.arange(pulse.shape[0]) / fs
    dense_t = np.arange(0.0, times[-1], 1.0 / HRV_FS)
    dense = interpolate.CubicSpline(times, pulse)(dense_t)
    spread = float(np.std(dense))
    if spread <= 0:
        return None
    distance = 0.6 * (60.0 / heart_rate_bpm) * HRV_FS
    peaks, _ = signal.find_peaks(dense, distance=distance, prominence=0.25 * spread)
    return dense_t[peaks] if peaks.size >= 3 else None


def normal_intervals(beats: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """拍の間隔（秒）と、中央値から 30% 以上外れていない（正常な）間隔かどうか。"""
    intervals = np.diff(beats)
    median = float(np.median(intervals))
    return intervals, np.abs(intervals - median) < HRV_INTERVAL_TOLERANCE * median


def rmssd_from_pulse(pulse: np.ndarray, fs: float, heart_rate_bpm: float) -> HrvResult | None:
    """連続した脈波（欠測なし）から RMSSD（ms）を求める。求められなければ None。

    中央値から 30% 以上外れる間隔を除き、隣り合う正常な間隔の差から計算する。
    """
    beats = detect_beats(pulse, fs, heart_rate_bpm)
    if beats is None:
        return None
    intervals, good = normal_intervals(beats)
    pairs = good[:-1] & good[1:]
    if int(pairs.sum()) < HRV_MIN_PAIRS:
        return None
    differences = np.diff(intervals)[pairs]
    return HrvResult(float(np.sqrt(np.mean(differences**2)) * 1000.0), int(beats.size))


def estimate_hrv(
    pulse: np.ndarray, usable: np.ndarray, heart: HeartEstimate, fs: float = FS
) -> tuple[HrvResult | None, list[str]]:
    """条件（心拍の信頼度 0.6 以上、使える連続区間 60 秒以上）を満たすときだけ RMSSD を求める。"""
    if heart.value is None or (heart.confidence or 0.0) < HRV_MIN_CONFIDENCE:
        return None, [f"心拍の信頼度が {HRV_MIN_CONFIDENCE} 未満のため、心拍変動は推定しません。"]
    run = longest_run(np.isfinite(pulse) & usable)
    if run is None or (run[1] - run[0]) / fs < HRV_MIN_RUN_SEC:
        return None, [f"使える連続区間が {HRV_MIN_RUN_SEC:.0f} 秒未満のため、心拍変動は推定しません。"]
    result = rmssd_from_pulse(pulse[run[0] : run[1]], fs, heart.value)
    if result is None:
        return None, ["拍の間隔を安定して検出できなかったため、心拍変動は推定しません。"]
    return result, []
