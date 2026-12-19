"""認識結果 → 発話・語・指標（純粋な計算）。"""

from __future__ import annotations

import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

NO_SPEECH_PROB_LIMIT = 0.6
AVG_LOGPROB_LIMIT = -1.0
# 空白で語を区切らない言語。話速は文字数で測る。
CHARACTER_LANGUAGES = frozenset({"ja", "zh"})


@dataclass(frozen=True)
class Word:
    text: str
    t0: float
    t1: float
    probability: float | None


@dataclass(frozen=True)
class Utterance:
    text: str
    t0: float
    t1: float
    words: tuple[Word, ...]

    @property
    def confidence(self) -> float | None:
        """語の確率の平均。語が無ければ None。"""
        probabilities = [word.probability for word in self.words if word.probability is not None]
        if not probabilities:
            return None
        return sum(probabilities) / len(probabilities)


def is_fabricated(segment: Mapping[str, Any]) -> bool:
    """無音や雑音から作られた文か（no_speech_prob が高く、avg_logprob が低い）。"""
    return (
        float(segment.get("no_speech_prob", 0.0)) > NO_SPEECH_PROB_LIMIT
        and float(segment.get("avg_logprob", 0.0)) < AVG_LOGPROB_LIMIT
    )


def _clamp(value: float, limit: float) -> float:
    return min(max(value, 0.0), limit)


def _probability(value: Any) -> float | None:
    if value is None:
        return None
    return min(max(float(value), 0.0), 1.0)


def convert_segments(
    segments: Iterable[Mapping[str, Any]], offset: float, limit: float
) -> tuple[list[Utterance], int]:
    """認識器の文を、動画全体の時刻の発話に直す。

    - 時刻は区間の先頭からの相対値なので offset を足し、0〜limit（動画の長さ）に切り詰める。
    - 作り話（`is_fabricated`）は捨て、その数を返す。空の文は数えずに捨てる。
    """
    utterances: list[Utterance] = []
    dropped = 0
    for segment in segments:
        text = str(segment["text"]).strip()
        if not text:
            continue
        if is_fabricated(segment):
            dropped += 1
            continue
        words: list[Word] = []
        for raw in segment.get("words") or ():
            label = str(raw["word"]).strip()
            if not label:
                continue
            start = _clamp(offset + float(raw["start"]), limit)
            end = max(start, _clamp(offset + float(raw["end"]), limit))
            words.append(Word(label, start, end, _probability(raw.get("probability"))))
        start = _clamp(offset + float(segment["start"]), limit)
        end = max(start, _clamp(offset + float(segment["end"]), limit))
        utterances.append(Utterance(text, start, end, tuple(words)))
    return utterances, dropped


def count_characters(text: str) -> int:
    """空白と記号（句読点を含む）を除いた文字数。"""
    return sum(1 for char in text if unicodedata.category(char)[0] not in "ZPSC")


def rate_unit(language: str) -> str:
    return "chars_per_min" if language in CHARACTER_LANGUAGES else "words_per_min"


def speech_rate(language: str, utterances: Sequence[Utterance], speech_seconds: float) -> float | None:
    """話速。空白で区切る言語は語数、日本語・中国語は文字数を、発話時間（分）で割る。"""
    if speech_seconds <= 0:
        return None
    if language in CHARACTER_LANGUAGES:
        amount = sum(count_characters(utterance.text) for utterance in utterances)
    else:
        amount = sum(len(utterance.words) for utterance in utterances)
    return amount / (speech_seconds / 60.0)
