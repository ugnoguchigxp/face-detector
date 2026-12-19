"""声の高さ（基本周波数 F0）の抽出と統計。"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from fd_voice.intervals import HOP_SECONDS, SAMPLE_RATE, Interval

FMIN_HZ = 65.0
FMAX_HZ = 500.0
FRAME_LENGTH = 1024
HOP_LENGTH = round(HOP_SECONDS * SAMPLE_RATE)
MIN_VOICED_SECONDS = 1.0
OCTAVE_SEMITONES = 12.0
MAX_SERIES_RATE_HZ = 30.0
MAX_SERIES_POINTS = 20000
MATCH_TOLERANCE_SECONDS = 1.5 * HOP_SECONDS


@dataclass(frozen=True)
class PitchTrack:
    """発話区間の中の F0。`t` は秒、`f0` は有声でなければ NaN。"""

    t: np.ndarray
    f0: np.ndarray


@dataclass(frozen=True)
class PitchStats:
    median_hz: float
    sd_semitones: float
    voiced_frames: int


def estimate_f0(samples: np.ndarray, intervals: Sequence[Interval]) -> PitchTrack:
    """発話区間だけに pyin を掛ける（全体に掛けると遅い）。"""
    import librosa

    times: list[np.ndarray] = []
    values: list[np.ndarray] = []
    for interval in intervals:
        begin = round(interval.start * SAMPLE_RATE)
        chunk = samples[begin : round(interval.end * SAMPLE_RATE)]
        if chunk.shape[0] < FRAME_LENGTH:
            continue
        f0, _, _ = librosa.pyin(
            chunk.astype(np.float32),
            fmin=FMIN_HZ,
            fmax=FMAX_HZ,
            sr=SAMPLE_RATE,
            frame_length=FRAME_LENGTH,
            hop_length=HOP_LENGTH,
            center=True,
        )
        values.append(f0)
        times.append(interval.start + np.arange(f0.shape[0]) * HOP_SECONDS)
    if not values:
        return PitchTrack(np.zeros(0), np.zeros(0))
    return PitchTrack(np.concatenate(times), np.concatenate(values))


def remove_octave_errors(f0: np.ndarray) -> tuple[np.ndarray, int]:
    """中央値から 1 オクターブ以上離れた値（倍音や半分の周波数への誤検出）を NaN にする。"""
    voiced = np.isfinite(f0)
    if not voiced.any():
        return f0.copy(), 0
    median = float(np.median(f0[voiced]))
    cleaned = f0.copy()
    with np.errstate(invalid="ignore", divide="ignore"):
        far = np.abs(12.0 * np.log2(f0 / median)) >= OCTAVE_SEMITONES
    far &= voiced
    cleaned[far] = np.nan
    return cleaned, int(far.sum())


def summarize(f0: np.ndarray) -> PitchStats | None:
    """有声フレームが 1 秒分に満たなければ None。標準偏差は、中央値を基準にした半音単位。"""
    voiced = f0[np.isfinite(f0)]
    if voiced.shape[0] * HOP_SECONDS < MIN_VOICED_SECONDS:
        return None
    median = float(np.median(voiced))
    semitones = 12.0 * np.log2(voiced / median)
    return PitchStats(median, float(np.std(semitones)), int(voiced.shape[0]))


def series_grid(duration: float) -> np.ndarray:
    """成果物の時刻。30Hz 以下・2万点以下に間引く。"""
    rate = min(MAX_SERIES_RATE_HZ, MAX_SERIES_POINTS / max(duration, 1e-9))
    return np.arange(0.0, duration, 1.0 / rate)


def resample_track(t: np.ndarray, values: np.ndarray, grid: np.ndarray) -> list[float | None]:
    """時刻 `t` の値を、grid の各時刻に最も近いフレーム（15ms 以内）の値で引く。NaN と範囲外は None。"""
    out: list[float | None] = []
    if t.shape[0] == 0:
        return [None] * grid.shape[0]
    positions = np.searchsorted(t, grid)
    for position, moment in zip(positions, grid, strict=True):
        candidates = [i for i in (position - 1, position) if 0 <= i < t.shape[0]]
        nearest = min(candidates, key=lambda i: abs(t[i] - moment))
        value = values[nearest]
        within = abs(t[nearest] - moment) <= MATCH_TOLERANCE_SECONDS
        out.append(float(value) if within and np.isfinite(value) else None)
    return out
