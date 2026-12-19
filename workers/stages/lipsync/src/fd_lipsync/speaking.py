"""口の動きと音声が重なる区間。音声と映像のずれは補正してから比較する。"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise

import numpy as np

from fd_lipsync.mouth import GRID_HZ

MIN_RUN_SECONDS = 0.3
MAX_GAP_SECONDS = 0.3
SILENCE_MARGIN_DB = 10.0
SILENCE_PERCENTILE = 5.0
MAD_FACTOR = 3.0
MIN_THRESHOLD = 1e-6


@dataclass(frozen=True)
class SpeakingRegion:
    t0: float
    t1: float
    mouth_activity: float


def activity_threshold(activity: np.ndarray) -> float | None:
    """動画全体の中央値 + 絶対偏差の中央値 × 3。有効な値が無ければ None。"""
    valid = activity[np.isfinite(activity)]
    if valid.size == 0:
        return None
    median = float(np.median(valid))
    mad = float(np.median(np.abs(valid - median)))
    return max(median + MAD_FACTOR * mad, MIN_THRESHOLD)


def audio_from_envelope(envelope: np.ndarray) -> np.ndarray:
    """包絡線が、無音の水準（下位 5 パーセンタイル）+ 10dB 以上の格子点。"""
    valid = envelope[np.isfinite(envelope)]
    if valid.size == 0:
        return np.zeros(envelope.shape, dtype=bool)
    floor = float(np.percentile(valid, SILENCE_PERCENTILE))
    return np.isfinite(envelope) & (envelope >= floor + SILENCE_MARGIN_DB)


def audio_from_utterances(utterances: Sequence[tuple[float, float]], grid: np.ndarray) -> np.ndarray:
    """音声認識の発話区間の内側の格子点。"""
    mask = np.zeros(grid.shape, dtype=bool)
    for t0, t1 in utterances:
        mask |= (grid >= t0) & (grid <= t1)
    return mask


def shift_to_mouth_time(audio_mask: np.ndarray, offset_seconds: float) -> np.ndarray:
    """音声の時刻の真偽列を、口の時刻に直す。音声が offset 秒遅れているなら、口の t は音声の t + offset。"""
    shift = round(offset_seconds * GRID_HZ)
    out = np.zeros(audio_mask.shape, dtype=bool)
    count = audio_mask.shape[0]
    if shift >= 0:
        out[: count - shift] = audio_mask[shift:]
    else:
        out[-shift:] = audio_mask[: count + shift]
    return out


def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """真が続く範囲（開始, 終了の次）の一覧。"""
    padded = np.concatenate([[False], mask, [False]]).astype(np.int8)
    edges = np.flatnonzero(np.diff(padded))
    return [(int(a), int(b)) for a, b in zip(edges[0::2], edges[1::2], strict=True)]


def clean_mask(mask: np.ndarray) -> np.ndarray:
    """0.3 秒未満の途切れを結合し、0.3 秒未満の区間を捨てる。"""
    min_run = round(MIN_RUN_SECONDS * GRID_HZ)
    out = mask.copy()
    found = runs(out)
    for (_, end), (start, _) in pairwise(found):
        if start - end < min_run:
            out[end:start] = True
    for start, end in runs(out):
        if end - start < min_run:
            out[start:end] = False
    return out


def find_regions(
    activity: np.ndarray, grid: np.ndarray, audio_in_mouth_time: np.ndarray | None
) -> list[SpeakingRegion]:
    """話している区間。audio が None のときは口の動きだけで決める（音声の無い動画での読唇用）。"""
    threshold = activity_threshold(activity)
    if threshold is None:
        return []
    moving = np.isfinite(activity) & (activity > threshold)
    if audio_in_mouth_time is not None:
        moving &= audio_in_mouth_time
    step = 1.0 / GRID_HZ
    regions = []
    for start, end in runs(clean_mask(moving)):
        values = activity[start:end]
        finite = values[np.isfinite(values)]
        mean = float(finite.mean()) if finite.size else 0.0
        regions.append(SpeakingRegion(float(grid[start]), float(grid[end - 1]) + step, mean))
    return regions


def total_seconds(regions: Sequence[SpeakingRegion]) -> float:
    return float(sum(region.t1 - region.t0 for region in regions))
