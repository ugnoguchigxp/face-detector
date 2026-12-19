"""文字起こしを、Mac のモデルを集めた API（OpenAI 互換の `/audio/transcriptions`）で呼ぶ。

API の場所とモデル名は `fd_common.local_api` の環境変数で渡す（`FD_MODEL_API_URL`、`FD_ASR_MODEL`）。
応答は `verbose_json`（文と語の時刻付き）を求め、`transcript.py` が読む Whisper の文の形に揃える。
"""

from __future__ import annotations

import io
import math
import wave
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np
from fd_common.local_api import (
    MODEL_LICENSE,
    MODEL_SOURCE,
    MODEL_VERSION,
    ModelApi,
    ModelApiError,
    api_config,
    model_name,
)

from fd_speech.vad import SAMPLE_RATE

MODEL_VAR = "FD_ASR_MODEL"
# 応答の言語が名前で返る実装（OpenAI など）のため。コードで返る実装はそのまま使う。
LANGUAGE_CODES = {
    "english": "en",
    "japanese": "ja",
    "chinese": "zh",
    "korean": "ko",
    "french": "fr",
    "german": "de",
    "spanish": "es",
    "italian": "it",
    "portuguese": "pt",
    "russian": "ru",
}


def wav_bytes(samples: np.ndarray) -> bytes:
    """−1〜1 の配列を 16kHz・モノラル・16bit の WAV にする。"""
    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        handle.writeframes(pcm.tobytes())
    return buffer.getvalue()


def language_code(value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ModelApiError("model API returned no language")
    name = value.strip().lower()
    code = LANGUAGE_CODES.get(name, name)
    if not (code.isascii() and code.isalpha() and 2 <= len(code) <= 3):
        raise ModelApiError("model API returned an unknown language")
    return code


def _span(item: Mapping[str, Any]) -> tuple[float, float]:
    start, end = float(item["start"]), float(item["end"])
    if not (math.isfinite(start) and math.isfinite(end)):
        raise ValueError("time is not finite")
    return start, end


def segments_with_words(response: Mapping[str, Any]) -> list[dict[str, Any]]:
    """文ごとに語を持たせる。語が応答の最上位にある形（OpenAI）では、語の中央の時刻に最も近い文へ振り分ける。"""
    segments = response.get("segments")
    if not isinstance(segments, list) or not all(isinstance(raw, Mapping) for raw in segments):
        raise ModelApiError("model API returned no segments")
    words = response.get("words")
    loose = [w for w in words if isinstance(w, Mapping)] if isinstance(words, list) else []
    try:
        result = [dict(raw) for raw in segments]
        spans = [_span(segment) for segment in result]
        needs = [i for i, segment in enumerate(result) if not segment.get("words")]
        for i in needs:
            result[i]["words"] = []
        if needs:
            for word in loose:
                w_start, w_end = _span(word)
                middle = (w_start + w_end) / 2
                nearest = min(needs, key=lambda i: max(spans[i][0] - middle, middle - spans[i][1], 0.0))
                result[nearest]["words"].append(word)
    except (KeyError, TypeError, ValueError) as error:
        raise ModelApiError("model API returned a malformed segment") from error
    return result


class ApiWhisper:
    version = MODEL_VERSION
    license = MODEL_LICENSE
    source = MODEL_SOURCE

    def __init__(self, api: ModelApi, model: str) -> None:
        self.name = model
        self._api = api

    def _request(self, samples: np.ndarray, language: str | None) -> dict[str, Any]:
        fields: dict[str, str | Sequence[str]] = {
            "model": self.name,
            "response_format": "verbose_json",
            "timestamp_granularities[]": ["segment", "word"],
            "temperature": "0",
        }
        if language is not None:
            fields["language"] = language
        return self._api.post_multipart(
            "/audio/transcriptions", fields, {"file": ("speech.wav", wav_bytes(samples), "audio/wav")}
        )

    def detect_language(self, samples: np.ndarray) -> tuple[str, float | None]:
        """言語を判定する。API は確率を返さないため、確率は None。"""
        return language_code(self._request(samples, None).get("language")), None

    def transcribe(self, samples: np.ndarray, language: str) -> list[dict[str, Any]]:
        return segments_with_words(self._request(samples, language))


def load_asr() -> ApiWhisper:
    return ApiWhisper(ModelApi(api_config()), model_name(MODEL_VAR))
