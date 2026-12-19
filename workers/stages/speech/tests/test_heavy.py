"""実物のモデルを動かす試験（`wp-check P5 --heavy`）。

API を `FD_MODEL_API_URL` と `FD_ASR_MODEL` で指定したときだけ動く（未設定ならスキップ）。
"""

import json
import re
import unicodedata
from pathlib import Path
from typing import Any

import av
import numpy as np
import pytest
from fd_common.contract import repo_root
from fd_common.local_api import ModelApiUnavailableError, api_config, model_name
from fd_common.synthetic import SAMPLE_RATE, read_wav
from fd_common.testing import run_main, synthetic_job

from fd_speech.__main__ import main

ROOT = repo_root()
AUDIO = ROOT / "fixtures" / "audio"
EXPECTED = json.loads((AUDIO / "expected.json").read_text(encoding="utf-8"))

pytestmark = pytest.mark.heavy


@pytest.fixture(autouse=True)
def model_api() -> None:
    try:
        api_config()
        model_name("FD_ASR_MODEL")
    except ModelApiUnavailableError as error:
        pytest.skip(f"model API not configured: {error}")


def job_for(tmp_path: Path, samples: np.ndarray, language: str = "auto") -> Path:
    job = synthetic_job(tmp_path, audio=samples, language=language)
    # 顔の台本は使わないので、動画の長さだけを音声に合わせる。
    meta_path = job / "stages" / "prepare" / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["durationSec"] = samples.shape[0] / SAMPLE_RATE
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    # 発話区間の検出モデルは data/models に置き、試験のたびに取得し直さない。
    manifest_path = job / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["modelsDir"] = str(ROOT / "data" / "models")
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    return job


def edit_distance(a: list[str], b: list[str]) -> int:
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        current = [i]
        for j, y in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (x != y)))
        previous = current
    return previous[-1]


def words_of(text: str) -> list[str]:
    return re.sub(r"[^\w\s]", " ", text.lower()).split()


def characters_of(text: str) -> list[str]:
    return [char for char in text if unicodedata.category(char)[0] not in "ZPSC"]


def recognized_text(result: dict[str, Any]) -> str:
    return " ".join(s["label"] for s in result["segments"] if s["kind"] == "speech.utterance")


def language_of(result: dict[str, Any]) -> str:
    return next(m["value"] for m in result["metrics"] if m["key"] == "speech.language")


def test_english_word_error_rate(tmp_path: Path) -> None:
    result = run_main("speech", main, job_for(tmp_path, read_wav(AUDIO / "say-en.wav")))
    assert result["status"] == "ok", result
    expected = words_of(EXPECTED["say-en.wav"]["text"])
    rate = edit_distance(expected, words_of(recognized_text(result))) / len(expected)
    assert rate <= 0.1
    assert language_of(result) == "en"


def test_japanese_character_error_rate(tmp_path: Path) -> None:
    result = run_main("speech", main, job_for(tmp_path, read_wav(AUDIO / "say-ja.wav")))
    assert result["status"] == "ok", result
    expected = characters_of(EXPECTED["say-ja.wav"]["text"])
    rate = edit_distance(expected, characters_of(recognized_text(result))) / len(expected)
    assert rate <= 0.15
    assert language_of(result) == "ja"
    assert next(m for m in result["metrics"] if m["key"] == "speech.speech_rate")["unit"] == "chars_per_min"


def test_silence_produces_no_sentences(tmp_path: Path) -> None:
    result = run_main("speech", main, job_for(tmp_path, np.zeros(10 * SAMPLE_RATE, dtype=np.float32)))
    assert result["status"] == "skipped"
    assert result["reason"] == "no_speech"
    assert [s for s in result["segments"] if s["kind"] == "speech.utterance"] == []


def extract_audio(video: Path) -> np.ndarray:
    """動画の音声を 16kHz・モノラル・16bit にして取り出す（前処理と同じ形式）。"""
    resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    chunks: list[np.ndarray] = []
    with av.open(str(video)) as container:
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    return np.concatenate(chunks).astype(np.float32) / 32768.0


@pytest.mark.sample
def test_own_sample_video_error_rate_is_reported(tmp_path: Path) -> None:
    video = ROOT / "data" / "samples" / "self.mp4"
    transcript = ROOT / "data" / "samples" / "self.txt"
    if not video.exists():
        pytest.skip("data/samples/self.mp4 がありません")
    result = run_main("speech", main, job_for(tmp_path, extract_audio(video)))
    assert result["status"] in {"ok", "skipped"}
    if transcript.exists() and result["status"] == "ok":
        text = transcript.read_text(encoding="utf-8")
        expected = characters_of(text)
        rate = edit_distance(expected, characters_of(recognized_text(result))) / max(1, len(expected))
        print(f"self.mp4 character error rate: {rate:.3f}")  # 合否の基準にはしない
