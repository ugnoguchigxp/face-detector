"""声の感情: 区間の分割と結合、ラベルの対応、全体の集計。モデルの呼び出しは model_ser.py。"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass

import numpy as np

from fd_voice.intervals import SAMPLE_RATE, Interval

MAX_CHUNK_SECONDS = 10.0
MIN_CHUNK_SECONDS = 1.0
MERGE_GAP_SECONDS = 1.0

EMOTIONS = ("anger", "disgust", "fear", "happy", "neutral", "other", "sad", "surprise", "unknown")
NOT_DOMINANT = ("other", "unknown")

# モデルの出力は「生气/angry」のように「中国語/英語」の形のことがある。英語の部分で引く。
_ENGLISH_TO_ID = {
    "angry": "anger",
    "anger": "anger",
    "disgusted": "disgust",
    "disgust": "disgust",
    "fearful": "fear",
    "fear": "fear",
    "happy": "happy",
    "neutral": "neutral",
    "other": "other",
    "sad": "sad",
    "surprised": "surprise",
    "surprise": "surprise",
    "unknown": "unknown",
}

Classifier = Callable[[np.ndarray], tuple[Sequence[str], Sequence[float]]]


@dataclass(frozen=True)
class ChunkResult:
    interval: Interval
    distribution: dict[str, float]

    @property
    def label(self) -> str:
        return max(EMOTIONS, key=lambda name: self.distribution[name])

    @property
    def confidence(self) -> float:
        return self.distribution[self.label]


@dataclass(frozen=True)
class Overall:
    dominant: str
    probability: float
    distribution: dict[str, float]
    window: Interval


def normalize_label(raw: str) -> str:
    """モデルのラベルを識別子にする。英語の部分（最後の「/」より後ろ）で引き、未知は unknown。"""
    english = raw.rsplit("/", 1)[-1].strip().strip("<>").lower()
    return _ENGLISH_TO_ID.get(english, "unknown")


def to_distribution(labels: Sequence[str], scores: Sequence[float]) -> dict[str, float] | None:
    """全分類の確率にする（合計が 1 になるよう正規化）。確率が使えない出力は None。"""
    if len(labels) != len(scores):
        return None
    distribution = dict.fromkeys(EMOTIONS, 0.0)
    for label, score in zip(labels, scores, strict=True):
        value = float(score)
        if not math.isfinite(value) or value < 0:
            return None
        distribution[normalize_label(label)] += value
    total = sum(distribution.values())
    if total <= 0:
        return None
    return {name: value / total for name, value in distribution.items()}


def split_long(intervals: Sequence[Interval]) -> list[Interval]:
    """10 秒を超える区間を 10 秒ごとに分ける。"""
    pieces: list[Interval] = []
    for interval in intervals:
        start = interval.start
        while interval.end - start > MAX_CHUNK_SECONDS:
            pieces.append(Interval(start, start + MAX_CHUNK_SECONDS))
            start += MAX_CHUNK_SECONDS
        pieces.append(Interval(start, interval.end))
    return pieces


def plan_chunks(intervals: Sequence[Interval]) -> list[Interval]:
    """推論する区間。10 秒ごとに分け、1 秒未満の区間は近い方の隣（間が 1 秒以内）と結合する。

    それでも 1 秒未満なら推論しない。
    """
    chunks = sorted(split_long(intervals), key=lambda item: item.start)
    while True:
        short = next((i for i, c in enumerate(chunks) if c.length < MIN_CHUNK_SECONDS), None)
        if short is None:
            return chunks
        gaps: list[tuple[float, int]] = []
        if short > 0:
            gaps.append((chunks[short].start - chunks[short - 1].end, short - 1))
        if short + 1 < len(chunks):
            gaps.append((chunks[short + 1].start - chunks[short].end, short + 1))
        gap, neighbour = min(gaps, default=(math.inf, -1))
        if gap > MERGE_GAP_SECONDS:
            del chunks[short]
            continue
        low, high = sorted((short, neighbour))
        chunks[low : high + 1] = [Interval(chunks[low].start, chunks[high].end)]


def classify_chunks(
    samples: np.ndarray, chunks: Sequence[Interval], classifier: Classifier
) -> list[ChunkResult]:
    results: list[ChunkResult] = []
    for chunk in chunks:
        part = samples[round(chunk.start * SAMPLE_RATE) : round(chunk.end * SAMPLE_RATE)]
        labels, scores = classifier(part)
        distribution = to_distribution(labels, scores)
        if distribution is not None:
            results.append(ChunkResult(chunk, distribution))
    return results


def summarize(results: Sequence[ChunkResult]) -> Overall | None:
    """区間の長さで重み付けした確率の平均。最大の分類を選ぶとき other と unknown は除く。"""
    weight = sum(r.interval.length for r in results)
    if not results or weight <= 0:
        return None
    mean = {
        name: sum(r.distribution[name] * r.interval.length for r in results) / weight for name in EMOTIONS
    }
    dominant = max((name for name in EMOTIONS if name not in NOT_DOMINANT), key=lambda name: mean[name])
    window = Interval(min(r.interval.start for r in results), max(r.interval.end for r in results))
    return Overall(dominant, mean[dominant], mean, window)
