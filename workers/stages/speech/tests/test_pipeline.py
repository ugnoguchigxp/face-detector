import json
from collections.abc import Mapping, Sequence
from contextlib import nullcontext
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fd_common import StageContext
from fd_common.contract import validation_errors
from fd_common.testing import run_main, synthetic_job

from fd_speech import __main__ as speech
from fd_speech.__main__ import Backends, analyse
from fd_speech.vad import CHUNK_SECONDS, SAMPLE_RATE

DURATION = 20.0


def probabilities(*spans: tuple[float, float]) -> list[float]:
    count = round(DURATION / CHUNK_SECONDS)
    return [1.0 if any(a <= i * CHUNK_SECONDS < b for a, b in spans) else 0.0 for i in range(count)]


class FakeRecognizer:
    name = "fake-whisper"
    version = "api"
    license = "unspecified"
    source = "local-api"

    def __init__(
        self, segments: Sequence[Mapping[str, Any]], languages: Mapping[str, float] | None = None
    ) -> None:
        self.segments = segments
        self.languages = languages or {"en": 0.9, "ja": 0.1}
        self.calls: list[tuple[int, str]] = []
        self.detected: list[int] = []

    def detect_language(self, samples: np.ndarray) -> tuple[str, float | None]:
        self.detected.append(samples.shape[0])
        language = max(self.languages, key=lambda code: self.languages[code])
        return language, self.languages[language]

    def transcribe(self, samples: np.ndarray, language: str) -> Sequence[Mapping[str, Any]]:
        self.calls.append((samples.shape[0], language))
        return self.segments


def sentence(text: str = "hello world", **overrides: Any) -> dict[str, Any]:
    base = {
        "text": f" {text}",
        "start": 1.2,
        "end": 1.9,
        "avg_logprob": -0.3,
        "no_speech_prob": 0.02,
        "words": [
            {"word": " hello", "start": 1.2, "end": 1.5, "probability": 0.9},
            {"word": " world", "start": 1.6, "end": 1.9, "probability": 0.7},
        ],
    }
    return {**base, **overrides}


def run(
    tmp_path: Path,
    recognizer: FakeRecognizer,
    probs: list[float],
    *,
    language: str = "auto",
    audio: bool = True,
) -> dict[str, Any]:
    samples = np.zeros(round(DURATION * SAMPLE_RATE), dtype=np.float32) if audio else None
    job = synthetic_job(tmp_path, audio=samples, language=language)
    backends = Backends(vad=lambda _samples: probs, asr=recognizer)

    def main(ctx: StageContext) -> None:
        analyse(ctx, lambda _models_dir: backends, nullcontext)

    return run_main("speech", main, job)


def metrics(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {metric["key"]: metric for metric in result["metrics"]}


def test_no_audio_is_skipped(tmp_path: Path) -> None:
    result = run(tmp_path, FakeRecognizer([]), [], audio=False)
    assert (result["status"], result["reason"]) == ("skipped", "no_audio")


@pytest.mark.parametrize(("faces", "reason"), [(1, "no_speech"), (2, "subject_ambiguous")])
def test_unattributed_audio_cannot_reach_asr(tmp_path: Path, faces: int, reason: str) -> None:
    job = synthetic_job(tmp_path, audio=np.ones(SAMPLE_RATE))
    prepare = job / "stages" / "prepare"
    if faces == 1:
        (prepare / "audio.wav").unlink()
    else:
        # 複数の顔が見つかった古いジョブに WAV が残っていても使わない。
        meta_path = prepare / "meta.json"
        meta = json.loads(meta_path.read_text())
        meta["faceCountMax"] = faces
        meta_path.write_text(json.dumps(meta))
    result = run_main("speech", lambda ctx: analyse(ctx, lambda _: pytest.fail("ASR loaded")), job)
    assert (result["status"], result["reason"]) == ("skipped", reason)
    assert not result["segments"]


def test_no_speech_is_skipped_without_recognizing(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    result = run(tmp_path, recognizer, probabilities())
    assert (result["status"], result["reason"]) == ("skipped", "no_speech")
    assert recognizer.calls == []


def test_everything_fabricated_is_skipped_as_no_speech(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence(no_speech_prob=0.95, avg_logprob=-1.8)])
    result = run(tmp_path, recognizer, probabilities((5.0, 6.0)))
    assert (result["status"], result["reason"]) == ("skipped", "no_speech")
    assert "1" in result["message"]


def test_words_get_the_start_time_of_their_region_added(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    result = run(tmp_path, recognizer, probabilities((10.2, 12.0)))
    assert result["status"] == "ok"
    assert validation_errors("stage-result", result) == []
    # 区間は 10.2 秒の 0.2 秒前から（32ms の刻みの分だけずれる）。語は区間の先頭 + 相対 1.2〜1.5 秒。
    first_word = next(s for s in result["segments"] if s["kind"] == "speech.word")
    region_start = first_word["t0"] - 1.2
    assert region_start == pytest.approx(10.0, abs=0.05)
    assert first_word["t1"] - region_start == pytest.approx(1.5)
    assert first_word["label"] == "hello"
    assert first_word["data"] == {"probability": 0.9}


def test_segments_and_metrics_for_english(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    result = run(tmp_path, recognizer, probabilities((10.2, 12.0)))
    utterance = next(s for s in result["segments"] if s["kind"] == "speech.utterance")
    assert utterance["label"] == "hello world"
    assert utterance["data"] == {"language": "en", "words": 2}
    assert utterance["confidence"] == pytest.approx(0.8)
    by_key = metrics(result)
    assert by_key["speech.language"]["value"] == "en"
    assert by_key["speech.language"]["detail"] == {"probability": 0.9}
    assert by_key["speech.language"]["confidence"] == 0.9
    assert by_key["speech.word_count"]["value"] == 2
    assert by_key["speech.speech_rate"]["unit"] == "words_per_min"
    speech_seconds = by_key["speech.speech_ratio"]["value"] * DURATION
    assert by_key["speech.speech_rate"]["value"] == pytest.approx(2 / (speech_seconds / 60))
    assert 0.0 < by_key["speech.speech_ratio"]["value"] < 1.0
    assert {model["name"] for model in result["models"]} == {"fake-whisper", "silero-vad"}
    assert recognizer.calls[0][1] == "en"


def test_japanese_rate_is_in_characters(tmp_path: Path) -> None:
    raw = sentence(
        "今日は、天気です。", words=[{"word": "今日", "start": 0.1, "end": 0.4, "probability": 0.9}]
    )
    recognizer = FakeRecognizer([raw], {"ja": 0.8, "en": 0.2})
    result = run(tmp_path, recognizer, probabilities((2.0, 4.0)))
    by_key = metrics(result)
    assert by_key["speech.language"]["value"] == "ja"
    assert by_key["speech.speech_rate"]["unit"] == "chars_per_min"
    speech_seconds = by_key["speech.speech_ratio"]["value"] * DURATION
    assert by_key["speech.speech_rate"]["value"] == pytest.approx(7 / (speech_seconds / 60))
    assert any("形態素" in note for note in by_key["speech.word_count"]["quality"]["notes"])


def test_specified_language_skips_detection(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    result = run(tmp_path, recognizer, probabilities((2.0, 4.0)), language="ja")
    assert recognizer.detected == []
    assert recognizer.calls[0][1] == "ja"
    language = metrics(result)["speech.language"]
    assert (language["value"], language["confidence"], language["method"]) == ("ja", None, "manifest")


def test_auto_language_is_detected_once_on_the_first_region_and_used_for_all(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    run(tmp_path, recognizer, probabilities((2.0, 3.0), (8.0, 9.0), (14.0, 15.0)))
    assert len(recognizer.detected) == 1
    assert recognizer.detected[0] == recognizer.calls[0][0]
    assert [language for _, language in recognizer.calls] == ["en", "en", "en"]


def test_language_detection_uses_at_most_thirty_seconds(tmp_path: Path) -> None:
    recognizer = FakeRecognizer([sentence()])
    samples_per_second = SAMPLE_RATE
    run(tmp_path, recognizer, probabilities((0.5, 19.5)))
    assert recognizer.detected[0] <= 30 * samples_per_second


def test_dropped_sentences_are_reported_in_notes(tmp_path: Path) -> None:
    fabricated = sentence("ご視聴ありがとうございました", no_speech_prob=0.9, avg_logprob=-1.4)
    recognizer = FakeRecognizer([sentence(), fabricated])
    result = run(tmp_path, recognizer, probabilities((2.0, 4.0)))
    assert [s["label"] for s in result["segments"] if s["kind"] == "speech.utterance"] == ["hello world"]
    assert any("1 件" in note for note in metrics(result)["speech.word_count"]["quality"]["notes"])


def test_times_never_exceed_the_video_duration(tmp_path: Path) -> None:
    late = sentence(end=50.0, words=[{"word": " x", "start": 1.0, "end": 99.0, "probability": 0.5}])
    result = run(tmp_path, FakeRecognizer([late]), probabilities((18.0, 19.9)))
    assert all(0.0 <= s["t0"] <= s["t1"] <= DURATION for s in result["segments"])


def test_no_audio_does_not_load_models(tmp_path: Path) -> None:
    loaded: list[Path] = []

    def load(models_dir: Path) -> Backends:
        loaded.append(models_dir)
        raise AssertionError("must not load")

    job = synthetic_job(tmp_path)
    result = run_main("speech", lambda ctx: analyse(ctx, load, nullcontext), job)
    assert result["reason"] == "no_audio"
    assert loaded == []


def test_result_file_is_written_and_valid(tmp_path: Path) -> None:
    run(tmp_path, FakeRecognizer([sentence()]), probabilities((2.0, 4.0)))
    written = json.loads((tmp_path / "job" / "stages" / "speech" / "result.json").read_text(encoding="utf-8"))
    assert validation_errors("stage-result", written) == []


def test_main_uses_the_real_loader(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FD_HEAVY_LOCK", str(tmp_path / "heavy.lock"))
    monkeypatch.setattr(
        speech,
        "load_backends",
        lambda _dir: Backends(vad=lambda _s: probabilities((2.0, 4.0)), asr=FakeRecognizer([sentence()])),
    )
    audio = np.zeros(round(DURATION * SAMPLE_RATE), dtype=np.float32)
    result = run_main("speech", speech.main, synthetic_job(tmp_path, audio=audio))
    assert result["status"] == "ok"


def test_speech_rate_is_unknown_when_the_recognizer_returns_no_words(tmp_path: Path) -> None:
    result = run(tmp_path, FakeRecognizer([sentence(words=[])]), probabilities((2.0, 4.0)), language="en")
    rate = metrics(result)["speech.speech_rate"]
    assert rate["value"] is None
    assert any("語の時刻" in note for note in rate["quality"]["notes"])
    assert metrics(result)["speech.word_count"]["value"] == 0


class FailingRecognizer(FakeRecognizer):
    def transcribe(self, samples: np.ndarray, language: str) -> Sequence[Mapping[str, Any]]:
        from fd_common.local_api import ModelApiError

        raise ModelApiError("model API is unreachable (URLError)")


def test_an_unreachable_api_ends_the_stage_as_unavailable(tmp_path: Path) -> None:
    result = run(tmp_path, FailingRecognizer([]), probabilities((2.0, 4.0)))
    assert (result["status"], result["reason"]) == ("skipped", "model_unavailable")
