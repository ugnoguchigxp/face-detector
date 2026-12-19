"""呼吸: 肩の動き、脈波の振幅の変調、拍の間隔の変動から推定し、融合する。"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage, signal

from fd_vitals.heart import detect_beats, normal_intervals
from fd_vitals.rppg import bandpass, spectral_peak
from fd_vitals.timeline import FS, longest_run, resample_gapped, uniform_grid

RESP_BAND = (0.1, 0.5)
"""6〜30 回/分。"""
RESP_FS = 10.0
MIN_SNR_DB = 3.0
AGREE_BPM = 3.0
MIN_DURATION_SEC = 15.0
"""これ未満の動画では呼吸を推定しない。

指示書の本文は 30 秒だが、受け入れ条件（20 秒の動画で呼吸 15±2 回/分）と両立させるため 15 秒にしている。
"""
PULSE_SOURCE_MIN_SEC = 30.0
"""脈波から作る信号（振幅・間隔）は帯域の下端に偽のピークが出やすいので、30 秒以上の連続区間を要求する。"""
MIN_VISIBILITY = 0.5
HALF_WIDTH_HZ = 0.06
EDGE_MARGIN_HZ = 0.03
CONFIDENCE_SPAN_DB = 12.0
DISAGREEMENT_FACTOR = 0.6
SOURCE_ORDER = ("shoulders", "pulse_amplitude", "pulse_interval")


@dataclass(frozen=True)
class SourceEstimate:
    name: str
    bpm: float
    snr_db: float
    wave: np.ndarray
    """帯域通過後の信号（RESP_FS の等間隔、使った連続区間の外は NaN）。"""

    @property
    def usable(self) -> bool:
        return self.snr_db >= MIN_SNR_DB


@dataclass
class RespEstimate:
    value: float | None
    confidence: float | None
    snr_db: float | None
    sources: list[str]
    notes: list[str] = field(default_factory=list)
    wave: np.ndarray | None = None
    estimates: list[SourceEstimate] = field(default_factory=list)
    grid: np.ndarray | None = None
    """wave の時刻（秒）。"""


def analyze_source(name: str, x: np.ndarray, min_sec: float = MIN_DURATION_SEC) -> SourceEstimate | None:
    """RESP_FS の等間隔の信号（欠測は NaN）の最長の連続区間から、呼吸のピークと SNR を求める。"""
    run = longest_run(np.isfinite(x))
    if run is None or (run[1] - run[0]) / RESP_FS < min_sec:
        return None
    filtered = bandpass(signal.detrend(x[run[0] : run[1]], type="linear"), RESP_BAND, RESP_FS)
    peak = spectral_peak(
        filtered,
        RESP_FS,
        RESP_BAND,
        half_width=HALF_WIDTH_HZ,
        segment_sec=40.0,
        nfft=2048,
        edge_margin=EDGE_MARGIN_HZ,
    )
    if peak is None:
        return None
    wave = np.full(x.shape[0], np.nan)
    wave[run[0] : run[1]] = filtered
    return SourceEstimate(name, peak.freq_hz * 60.0, peak.snr_db, wave)


def shoulder_signal(grid: np.ndarray, t: np.ndarray, shoulders: np.ndarray, box: np.ndarray) -> np.ndarray:
    """両肩の y の平均を、顔の枠の高さ（動画全体での中央値）で割って RESP_FS の等間隔にする。"""
    heights = box[:, 3] - box[:, 1]
    heights = heights[np.isfinite(heights) & (heights > 0)]
    if heights.size == 0:
        return np.full(grid.shape[0], np.nan)
    both = (shoulders[:, :, 2] >= MIN_VISIBILITY).all(axis=1)
    y = np.where(both, shoulders[:, :, 1].mean(axis=1), np.nan)
    return resample_gapped(grid, t, y / float(np.median(heights)))


def amplitude_signal(grid: np.ndarray, pulse_grid: np.ndarray, pulse: np.ndarray, fs: float) -> np.ndarray:
    """脈波の包絡線（振幅の変化）を RESP_FS の等間隔にする。"""
    out = np.full(grid.shape[0], np.nan)
    run = longest_run(np.isfinite(pulse))
    if run is None or (run[1] - run[0]) / fs < MIN_DURATION_SEC:
        return out
    segment = pulse[run[0] : run[1]]
    envelope = ndimage.uniform_filter1d(np.abs(signal.hilbert(segment)), size=round(fs), mode="nearest")
    return resample_gapped(grid, pulse_grid[run[0] : run[1]], envelope, nominal_dt=1.0 / fs)


def interval_signal(
    grid: np.ndarray, pulse_grid: np.ndarray, pulse: np.ndarray, heart_bpm: float, fs: float
) -> np.ndarray:
    """拍の間隔の系列（呼吸による変動）を RESP_FS の等間隔にする。"""
    out = np.full(grid.shape[0], np.nan)
    run = longest_run(np.isfinite(pulse))
    if run is None or (run[1] - run[0]) / fs < MIN_DURATION_SEC:
        return out
    beats = detect_beats(pulse[run[0] : run[1]], fs, heart_bpm)
    if beats is None:
        return out
    intervals, good = normal_intervals(beats)
    if int(good.sum()) < 8:
        return out
    centers = (beats[:-1] + beats[1:]) / 2.0 + float(pulse_grid[run[0]])
    inside = (grid >= centers[good][0]) & (grid <= centers[good][-1])
    out[inside] = np.interp(grid[inside], centers[good], intervals[good])
    return out


def fuse(estimates: list[SourceEstimate]) -> RespEstimate:
    """使える信号（SNR 3dB 以上）を融合する。

    互いに 3 回/分以内で一致するものがあれば、その SNR 重み付き平均。
    無ければ肩を優先（肩が無ければ SNR が最大のもの）。
    """
    usable = sorted((e for e in estimates if e.usable), key=lambda e: SOURCE_ORDER.index(e.name))
    result = RespEstimate(None, None, None, [], estimates=estimates)
    if not usable:
        result.notes.append("使える呼吸の信号がないため、呼吸は推定しません（どの信号も SNR 3dB 未満）。")
        return result
    group: list[SourceEstimate] = []
    for anchor in usable:
        members = [e for e in usable if 0.0 <= e.bpm - anchor.bpm <= AGREE_BPM]
        weight = sum(e.snr_db for e in members)
        if len(members) > len(group) or (
            len(members) == len(group) and weight > sum(e.snr_db for e in group)
        ):
            group = members
    penalty = 1.0
    if len(group) < 2 <= len(usable):
        shoulders = [e for e in usable if e.name == "shoulders"]
        group = shoulders or [max(usable, key=lambda e: e.snr_db)]
        penalty = DISAGREEMENT_FACTOR
        result.notes.append("呼吸の信号どうしの結果が食い違うため、参考度を下げています。")
    weights = np.array([10.0 ** (e.snr_db / 10.0) for e in group])
    result.value = float(np.average([e.bpm for e in group], weights=weights))
    result.snr_db = max(e.snr_db for e in group)
    result.confidence = float(np.clip((result.snr_db - MIN_SNR_DB) / CONFIDENCE_SPAN_DB, 0.0, 1.0) * penalty)
    result.sources = [e.name for e in group]
    result.wave = group[0].wave
    return result


def estimate_respiration(
    *,
    duration_sec: float,
    t: np.ndarray,
    shoulders: np.ndarray,
    box: np.ndarray,
    pulse_grid: np.ndarray,
    pulse: np.ndarray,
    heart_bpm: float | None,
    pulse_usable: np.ndarray,
    fs: float = FS,
) -> RespEstimate:
    """肩と脈波から呼吸（回/分）を推定する。動画が短い、または使える信号が無ければ value は None。"""
    if duration_sec < MIN_DURATION_SEC:
        return RespEstimate(
            None, None, None, [], [f"動画が短いため（{MIN_DURATION_SEC:.0f} 秒未満）呼吸は推定しません。"]
        )
    grid = uniform_grid(t, RESP_FS)
    candidates: list[tuple[str, np.ndarray]] = [("shoulders", shoulder_signal(grid, t, shoulders, box))]
    usable_pulse = np.where(pulse_usable, pulse, np.nan)
    if np.isfinite(usable_pulse).any():
        candidates.append(("pulse_amplitude", amplitude_signal(grid, pulse_grid, usable_pulse, fs)))
        if heart_bpm is not None:
            candidates.append(
                ("pulse_interval", interval_signal(grid, pulse_grid, usable_pulse, heart_bpm, fs))
            )
    estimates = [
        e
        for name, x in candidates
        if (e := analyze_source(name, x, MIN_DURATION_SEC if name == "shoulders" else PULSE_SOURCE_MIN_SEC))
        is not None
    ]
    result = fuse(estimates)
    result.grid = grid
    return result
