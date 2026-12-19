"""口の動きと音声の包絡線の相互相関によるずれと信頼度。

ずれの符号: 正 = 音声が映像より遅れている。
音声を d 秒遅らせると、口が動いた時刻 t の d 秒後に音声の変化が現れる。したがって
`corr(mouth(t), audio(t + lag))` が最大になる lag が d。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from fd_lipsync.mouth import GRID_HZ

MAX_LAG_SECONDS = 0.5
MIN_OVERLAP_SECONDS = 3.0
CONFIDENCE_LOW = 0.05
CONFIDENCE_HIGH = 0.30


@dataclass(frozen=True)
class SyncResult:
    offset_ms: float | None
    confidence: float | None
    overlap_ratio: float | None
    note: str | None = None


def _correlation(a: np.ndarray, b: np.ndarray) -> float | None:
    """2 つの系列（欠測を除いた対）のピアソン相関。分散 0 なら None。"""
    valid = np.isfinite(a) & np.isfinite(b)
    if valid.sum() < 3:
        return None
    x, y = a[valid], b[valid]
    x = x - x.mean()
    y = y - y.mean()
    denominator = np.sqrt((x**2).sum() * (y**2).sum())
    if denominator <= 1e-12:
        return None
    return float((x * y).sum() / denominator)


def lag_correlations(mouth: np.ndarray, audio: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """lag（格子の数。−15〜+15）ごとの相関。取れない lag は NaN。欠測は対ごとに除く（0 で埋めない）。"""
    max_lag = round(MAX_LAG_SECONDS * GRID_HZ)
    lags = np.arange(-max_lag, max_lag + 1)
    values = np.full(lags.shape, np.nan)
    count = mouth.shape[0]
    for index, lag in enumerate(lags):
        if lag >= 0:
            a, b = mouth[: count - lag], audio[lag:]
        else:
            a, b = mouth[-lag:], audio[: count + lag]
        correlation = _correlation(a, b)
        if correlation is not None:
            values[index] = correlation
    return lags, values


def estimate_offset(mouth_motion: np.ndarray, audio_change: np.ndarray) -> SyncResult:
    """口の動きの大きさと、包絡線の変化の大きさから、ずれ（ms）と信頼度（0〜1）を求める。"""
    both = np.isfinite(mouth_motion) & np.isfinite(audio_change)
    overlap = float(both.sum()) / GRID_HZ
    ratio = float(both.mean()) if both.size else None
    if overlap < MIN_OVERLAP_SECONDS:
        return SyncResult(None, None, ratio, "口の動きと音声が同時に得られた時間が短すぎます")

    # 平均 0・分散 1 にそろえる（共通の有効な区間で）。
    mean_m, std_m = mouth_motion[both].mean(), mouth_motion[both].std()
    mean_a, std_a = audio_change[both].mean(), audio_change[both].std()
    if std_m <= 1e-9 or std_a <= 1e-9:
        return SyncResult(None, None, ratio, "口の動きまたは音声の変化がほとんどありません")
    mouth = np.where(both, (mouth_motion - mean_m) / std_m, np.nan)
    audio = np.where(both, (audio_change - mean_a) / std_a, np.nan)

    lags, correlations = lag_correlations(mouth, audio)
    peak = int(np.nanargmax(correlations))
    lag = float(lags[peak])
    if 0 < peak < lags.shape[0] - 1 and np.isfinite(correlations[peak - 1 : peak + 2]).all():
        left, centre, right = correlations[peak - 1 : peak + 2]
        curvature = left - 2 * centre + right
        if curvature < 0:
            lag += 0.5 * (left - right) / curvature
    others = np.delete(correlations, peak)
    others = others[np.isfinite(others)]
    spread = float(correlations[peak] - np.median(others)) if others.size else 0.0
    confidence = float(np.clip((spread - CONFIDENCE_LOW) / (CONFIDENCE_HIGH - CONFIDENCE_LOW), 0.0, 1.0))
    note = None
    if peak in (0, lags.shape[0] - 1):
        note = "相関の最大が探索範囲（±0.5 秒）の端にあります"
    return SyncResult(float(lag / GRID_HZ * 1000.0), confidence, ratio, note)
