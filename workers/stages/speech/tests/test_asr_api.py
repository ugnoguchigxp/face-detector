from __future__ import annotations

import io
import json
import wave
from urllib.request import Request

import numpy as np
import pytest
from fd_common.local_api import ModelApi, ModelApiConfig, ModelApiError

from fd_speech.asr_api import ApiWhisper, language_code, segments_with_words, wav_bytes

URL = "http://127.0.0.1:8080/v1"


class Recorder:
    def __init__(self, answer: object) -> None:
        self.answer = answer
        self.requests: list[Request] = []

    def __call__(self, request: Request, timeout: float) -> bytes:
        self.requests.append(request)
        return json.dumps(self.answer).encode()


def whisper(recorder: Recorder) -> ApiWhisper:
    return ApiWhisper(ModelApi(ModelApiConfig(URL, None, 5.0), recorder), "my-whisper")


def test_wav_bytes_are_16k_mono_16bit() -> None:
    data = wav_bytes(np.array([0.0, 0.5, -2.0], dtype=np.float32))
    with wave.open(io.BytesIO(data), "rb") as handle:
        assert (handle.getframerate(), handle.getnchannels(), handle.getsampwidth()) == (16000, 1, 2)
        pcm = np.frombuffer(handle.readframes(3), dtype="<i2")
    assert pcm.tolist() == [0, 16383, -32767]


@pytest.mark.parametrize(
    ("value", "code"), [("english", "en"), ("Japanese", "ja"), ("en", "en"), (" zh ", "zh")]
)
def test_language_code(value: str, code: str) -> None:
    assert language_code(value) == code


@pytest.mark.parametrize("value", [None, "", 3, "klingon", "日本語"])
def test_missing_language_is_an_error(value: object) -> None:
    with pytest.raises(ModelApiError):
        language_code(value)


def test_nested_words_are_kept() -> None:
    nested = {"text": " hi", "start": 0.0, "end": 1.0, "words": [{"word": " hi", "start": 0.1, "end": 0.4}]}
    assert segments_with_words({"segments": [nested], "words": [{"word": "x", "start": 0, "end": 1}]}) == [
        nested
    ]


def test_top_level_words_are_assigned_by_their_middle() -> None:
    response = {
        "segments": [
            {"text": " a b", "start": 0.0, "end": 1.0},
            {"text": " c", "start": 1.0, "end": 2.0},
        ],
        "words": [
            {"word": "a", "start": 0.0, "end": 0.4},
            {"word": "b", "start": 0.6, "end": 1.4},
            {"word": "c", "start": 1.5, "end": 2.0},
        ],
    }
    segments = segments_with_words(response)
    assert [[w["word"] for w in s["words"]] for s in segments] == [["a", "b"], ["c"]]


def test_words_between_segments_go_to_the_nearest() -> None:
    response = {
        "segments": [{"text": "a", "start": 0.0, "end": 1.0}, {"text": "b", "start": 2.0, "end": 3.0}],
        "words": [
            {"word": "a", "start": 1.0, "end": 1.2},
            {"word": "b", "start": 1.7, "end": 1.9},
            {"word": "c", "start": 3.1, "end": 3.3},
        ],
    }
    assert [[w["word"] for w in s["words"]] for s in segments_with_words(response)] == [["a"], ["b", "c"]]


@pytest.mark.parametrize(
    "response",
    [
        {"segments": [{"text": "a", "start": 0.0}]},
        {"segments": [{"text": "a", "start": None, "end": 1.0}]},
        {"segments": [{"text": "a", "start": "nan", "end": 1.0}]},
        {"segments": [{"text": "a", "start": 0.0, "end": 1.0}], "words": [{"word": "x", "start": 0.1}]},
    ],
)
def test_missing_times_are_api_errors(response: dict) -> None:
    with pytest.raises(ModelApiError, match="malformed"):
        segments_with_words(response)


def test_segments_without_words_get_none() -> None:
    assert segments_with_words({"segments": [{"text": "a", "start": 0, "end": 1}]})[0]["words"] == []


@pytest.mark.parametrize("response", [{}, {"segments": None}, {"segments": ["text"]}])
def test_malformed_segments_are_errors(response: dict) -> None:
    with pytest.raises(ModelApiError):
        segments_with_words(response)


def fields_of(request: Request) -> dict[str, list[str]]:
    boundary = request.get_header("Content-type").split("boundary=")[1].encode()
    fields: dict[str, list[str]] = {}
    for part in request.data.split(b"--" + boundary):
        if b'name="' not in part or b"filename=" in part:
            continue
        head, _, value = part.partition(b"\r\n\r\n")
        name = head.split(b'name="')[1].split(b'"')[0].decode()
        fields.setdefault(name, []).append(value.removesuffix(b"\r\n").decode())
    return fields


def test_detect_language_sends_no_language_and_has_no_probability() -> None:
    recorder = Recorder({"language": "english", "segments": []})
    assert whisper(recorder).detect_language(np.zeros(160, dtype=np.float32)) == ("en", None)
    request = recorder.requests[0]
    assert request.full_url == f"{URL}/audio/transcriptions"
    fields = fields_of(request)
    assert "language" not in fields
    assert fields["model"] == ["my-whisper"]
    assert fields["response_format"] == ["verbose_json"]
    assert fields["timestamp_granularities[]"] == ["segment", "word"]
    assert b'filename="speech.wav"' in request.data


def test_transcribe_sends_the_language() -> None:
    segment = {"text": " hi", "start": 0.0, "end": 0.5, "words": [{"word": "hi", "start": 0.0, "end": 0.5}]}
    recorder = Recorder({"language": "ja", "segments": [segment]})
    model = whisper(recorder)
    assert model.transcribe(np.zeros(160, dtype=np.float32), "ja") == [segment]
    assert fields_of(recorder.requests[0])["language"] == ["ja"]
    assert (model.name, model.version, model.license, model.source) == (
        "my-whisper",
        "api",
        "unspecified",
        "local-api",
    )
