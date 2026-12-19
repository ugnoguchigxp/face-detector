"""解析する発話区間の決定。音声認識の結果があればそれを、無ければエネルギーによる簡易な検出を使う。"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

import numpy as np

SAMPLE_RATE = 16000
FRAME_SECONDS = 0.025
HOP_SECONDS = 0.010
THRESHOLD_ABOVE_FLOOR_DB = 10.0
FLOOR_PERCENTILE = 10.0
MERGE_GAP_SECONDS = 0.3
MIN_REGION_SECONDS = 0.5
MIN_TOTAL_SECONDS = 3.0
_DB_FLOOR = -100.0


@dataclass(frozen=True)
class Interval:
    start: float
    end: float

    @property
    def length(self) -> float:
        return self.end - self.start


def total_length(intervals: Iterable[Interval]) -> float:
    return sum(interval.length for interval in intervals)


def merge_close(intervals: Iterable[Interval], max_gap: float) -> list[Interval]:
    """重なり、または max_gap 秒未満しか空いていない区間をつなぐ。"""
    merged: list[Interval] = []
    for interval in sorted(intervals, key=lambda item: item.start):
        if merged and interval.start - merged[-1].end < max_gap:
            merged[-1] = Interval(merged[-1].start, max(merged[-1].end, interval.end))
        else:
            merged.append(interval)
    return merged


def from_speech_result(result: Mapping[str, Any], duration: float) -> list[Interval]:
    """音声認識の結果の `speech.utterance` を、動画の長さに収めて区間にする。"""
    found: list[Interval] = []
    for segment in result.get("segments", []):
        if segment.get("kind") != "speech.utterance":
            continue
        start = max(0.0, float(segment["t0"]))
        end = min(duration, float(segment["t1"]))
        if end > start:
            found.append(Interval(start, end))
    return merge_close(found, 0.0)


def frame_energy_db(samples: np.ndarray) -> np.ndarray:
    """10ms ごとの短時間エネルギー（dB。フルスケールの正弦波でおよそ −3dB、無音は −100dB）。"""
    frame = round(FRAME_SECONDS * SAMPLE_RATE)
    hop = round(HOP_SECONDS * SAMPLE_RATE)
    if samples.shape[0] < frame:
        samples = np.pad(samples, (0, frame - samples.shape[0]))
    count = 1 + (samples.shape[0] - frame) // hop
    squared = samples.astype(np.float64) ** 2
    cumulative = np.concatenate(([0.0], np.cumsum(squared)))
    starts = np.arange(count) * hop
    mean_square = (cumulative[starts + frame] - cumulative[starts]) / frame
    with np.errstate(divide="ignore"):
        db = 10.0 * np.log10(np.maximum(mean_square, 0.0))
    return np.maximum(db, _DB_FLOOR)


def detect_by_energy(samples: np.ndarray) -> list[Interval]:
    """全体の 10 パーセンタイル + 10dB を超える区間。短い途切れは結合し、短い区間は捨てる。"""
    if samples.shape[0] == 0:
        return []
    db = frame_energy_db(samples)
    threshold = float(np.percentile(db, FLOOR_PERCENTILE)) + THRESHOLD_ABOVE_FLOOR_DB
    active = db > threshold
    padded = np.concatenate(([False], active, [False]))
    edges = np.flatnonzero(padded[1:] != padded[:-1])
    regions = [
        Interval(float(begin) * HOP_SECONDS, float(finish) * HOP_SECONDS)
        for begin, finish in zip(edges[0::2], edges[1::2], strict=True)
    ]
    return [r for r in merge_close(regions, MERGE_GAP_SECONDS) if r.length >= MIN_REGION_SECONDS]


def choose_intervals(
    samples: np.ndarray, speech_result: Mapping[str, Any] | None, duration: float
) -> tuple[list[Interval], bool]:
    """解析する発話区間と、音声認識の結果を使ったかどうか。"""
    if speech_result is not None:
        return from_speech_result(speech_result, duration), True
    return detect_by_energy(samples), False
