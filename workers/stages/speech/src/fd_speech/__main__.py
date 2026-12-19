"""段階 `speech` の入口。`python -m fd_speech --job-dir <jobDir>`。

前処理の音声から発話区間を検出し、区間ごとに認識して、発話・語・指標を登録する。
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.heavy import heavy_lock
from fd_common.local_api import ModelApiError
from fd_common.synthetic import read_wav

from fd_speech.transcript import Utterance, convert_segments, rate_unit, speech_rate
from fd_speech.vad import SAMPLE_RATE, Region, shape_regions, total_length

LANGUAGE_DETECTION_SECONDS = 30.0


class Recognizer(Protocol):
    name: str
    version: str
    license: str
    source: str

    def detect_language(self, samples: np.ndarray) -> tuple[str, float | None]:
        """言語のコードと、分かればその確率。"""
        ...

    def transcribe(self, samples: np.ndarray, language: str) -> Sequence[Mapping[str, Any]]: ...


@dataclass(frozen=True)
class Backends:
    """推論の道具。試験では偽物を渡す。"""

    vad: Callable[[np.ndarray], Sequence[float]]
    asr: Recognizer


def load_backends(models_dir: Path) -> Backends:
    """発話区間の検出は手元のモデル、文字起こしは API。使えなければ `model_unavailable`。"""
    del models_dir
    try:
        from fd_speech.asr_api import load_asr

        asr = load_asr()
    except Exception as error:
        print(f"speech recognizer is not configured: {error}", file=sys.stderr)
        raise StageSkip(
            "model_unavailable",
            "音声認識の API が設定されていません（FD_MODEL_API_URL と FD_ASR_MODEL）",
        ) from error
    try:
        from fd_speech.model_vad import speech_probabilities
    except Exception as error:
        print(f"speech models could not be loaded: {type(error).__name__}", file=sys.stderr)
        raise StageSkip("model_unavailable", "発話区間の検出モデルを読み込めませんでした") from error
    return Backends(vad=speech_probabilities, asr=asr)


def _slice(samples: np.ndarray, region: Region) -> np.ndarray:
    return samples[round(region.start * SAMPLE_RATE) : round(region.end * SAMPLE_RATE)]


def _language(
    ctx: StageContext, backends: Backends, samples: np.ndarray, first: Region
) -> tuple[str, float | None]:
    """認識に使う言語と、その確率。auto なら最初の発話区間で判定した言語を全体に使う。"""
    if ctx.manifest.language != "auto":
        return ctx.manifest.language, None
    head = _slice(samples, Region(first.start, min(first.end, first.start + LANGUAGE_DETECTION_SECONDS)))
    return backends.asr.detect_language(head)


def analyse(
    ctx: StageContext,
    load: Callable[[Path], Backends],
    lock: Callable[[], AbstractContextManager[Any]] = heavy_lock,
) -> None:
    prep = ctx.prepare()
    samples = read_wav(ctx.require_audio())
    duration = float(prep.meta["durationSec"])

    utterances: list[Utterance] = []
    dropped = 0
    with lock():
        backends = load(ctx.models_dir)
        ctx.progress(0.05, "発話区間を検出中")
        regions = shape_regions(backends.vad(samples), duration)
        if not regions:
            raise StageSkip("no_speech", "発話が検出されませんでした")
        try:
            language, language_probability = _language(ctx, backends, samples, regions[0])
            for index, region in enumerate(regions):
                ctx.progress(0.1 + 0.85 * index / len(regions), "音声を認識中")
                converted, count = convert_segments(
                    backends.asr.transcribe(_slice(samples, region), language), region.start, duration
                )
                utterances.extend(converted)
                dropped += count
        except ModelApiError as error:
            print(f"speech recognizer failed: {error}", file=sys.stderr)
            raise StageSkip("model_unavailable", "音声認識の API から結果を得られませんでした") from error
    if not utterances:
        raise StageSkip("no_speech", f"認識できた発話がありませんでした（除外した文: {dropped}）")
    register(ctx, backends.asr, language, language_probability, regions, utterances, dropped, duration)


def register(
    ctx: StageContext,
    asr: Recognizer,
    language: str,
    language_probability: float | None,
    regions: Sequence[Region],
    utterances: Sequence[Utterance],
    dropped: int,
    duration: float,
) -> None:
    """発話・語・指標を登録する。"""
    for utterance in utterances:
        ctx.segment(
            "speech.utterance",
            utterance.t0,
            utterance.t1,
            utterance.text,
            confidence=utterance.confidence,
            data={"language": language, "words": len(utterance.words)},
        )
        for word in utterance.words:
            ctx.segment(
                "speech.word",
                word.t0,
                word.t1,
                word.text,
                confidence=word.probability,
                data={"probability": word.probability},
            )

    notes = [f"作り話の疑いがある文を {dropped} 件除外しました"] if dropped else []
    spoken = (min(u.t0 for u in utterances), max(u.t1 for u in utterances))
    speech_seconds = total_length(regions)
    words = sum(len(utterance.words) for utterance in utterances)
    in_characters = rate_unit(language) == "chars_per_min"

    ctx.metric(
        "speech.language",
        language,
        unit="category",
        confidence=language_probability,
        window=(regions[0].start, regions[0].end),
        method="manifest" if ctx.manifest.language != "auto" else "whisper-language-id",
        notes=notes,
        detail={"probability": language_probability},
    )
    ctx.metric(
        "speech.speech_ratio",
        min(1.0, speech_seconds / duration) if duration > 0 else None,
        unit="ratio",
        window=(0.0, duration),
        method="silero-vad",
        notes=notes,
    )
    ctx.metric(
        "speech.word_count",
        words,
        unit="count",
        window=spoken,
        method="whisper-word-timestamps",
        notes=[*notes, "日本語・中国語の語は認識器の単位で、形態素ではありません"]
        if in_characters
        else notes,
    )
    # 語の時刻を返さない API では語数が 0 になる。話速を 0 と出さず、算出できないとする。
    no_words = words == 0 and not in_characters
    ctx.metric(
        "speech.speech_rate",
        None if no_words else speech_rate(language, utterances, speech_seconds),
        unit=rate_unit(language),
        window=spoken,
        method="chars-per-speech-minute" if in_characters else "words-per-speech-minute",
        notes=[*notes, "認識結果に語の時刻がないため算出できません"] if no_words else notes,
    )
    ctx.model(asr.name, asr.version, license=asr.license, source=asr.source)
    ctx.model(
        "silero-vad",
        "v5 (onnx, pysilero-vad 2.1)",
        license="MIT",
        source="https://github.com/snakers4/silero-vad",
    )
    ctx.progress(1.0, "完了")


def main(ctx: StageContext) -> None:
    analyse(ctx, load_backends)


if __name__ == "__main__":
    run_stage("speech", main)
