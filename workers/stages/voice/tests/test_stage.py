import json
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.testing import run_main, set_stage_result, synthetic_job
from helpers import FakeClassifier, one_hot, silence, speech_result, two_tones

from fd_voice.__main__ import FALLBACK_NOTE, analyse


@contextmanager
def no_lock():
    yield


def run(job: Path, classifier=None, *, fail_load: bool = False) -> dict:
    def load(_models_dir: Path):
        if fail_load or classifier is None:
            raise RuntimeError("model missing")
        return classifier

    return run_main("voice", lambda ctx: analyse(ctx, load, no_lock), job)


def metrics(result: dict) -> dict:
    return {m["key"]: m for m in result["metrics"]}


def test_tones_without_speech_result_use_energy_detection(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, audio=two_tones())
    fake = FakeClassifier([one_hot(3), one_hot(3)])
    result = run(job, fake)
    assert result["status"] == "ok", result["message"]
    found = metrics(result)

    pitch = found["voice.pitch_mean"]
    assert pitch["unit"] == "hz"
    assert 220 * 0.97 <= pitch["value"] <= 330 * 1.03
    assert 2.5 <= pitch["detail"]["sdSemitones"] <= 5.5
    assert pitch["quality"]["usableRatio"] > 0.8
    assert FALLBACK_NOTE in pitch["quality"]["notes"]
    assert pitch["window"]["t0"] == pytest.approx(0.0, abs=0.05)

    pause = found["voice.pause_ratio"]
    assert pause["value"] == pytest.approx(0.2, abs=0.03)
    assert FALLBACK_NOTE in pause["quality"]["notes"]

    emotion = found["voice.emotion_dominant"]
    assert emotion["value"] == "happy"
    assert emotion["confidence"] == pytest.approx(1.0)
    assert FALLBACK_NOTE in emotion["quality"]["notes"]
    assert any("参考値" in note for note in emotion["quality"]["notes"])
    assert not any("怒っている" in note for note in emotion["quality"]["notes"])
    assert sum(emotion["detail"]["distribution"].values()) == pytest.approx(1.0)
    assert [m["name"] for m in result["models"]] == ["emotion2vec_plus_base"]

    segments = [s for s in result["segments"] if s["kind"] == "voice.emotion"]
    assert [(round(s["t0"], 1), round(s["t1"], 1)) for s in segments] == [(0.0, 2.0), (3.0, 5.0)]
    assert segments[0]["label"] == "happy"
    assert set(segments[0]["data"]["distribution"]) >= {"anger", "unknown"}
    assert fake.lengths == pytest.approx([2.0, 2.0], abs=0.05)

    # 成果物の時系列
    artifact = next(a for a in result["artifacts"] if a["name"] == "voice.pitch")
    series = json.loads((job / "stages" / "voice" / artifact["path"]).read_text())
    assert set(series["series"]) == {"f0Hz", "energyDb"}
    assert len(series["t"]) == len(series["series"]["f0Hz"]) == 150
    voiced = [v for v in series["series"]["f0Hz"] if v is not None]
    assert len(voiced) > 80
    assert series["series"]["f0Hz"][int(2.5 * 30)] is None
    assert min(series["series"]["energyDb"][:55]) > -40
    assert series["series"]["energyDb"][int(2.5 * 30)] < -80


def test_speech_result_is_used_when_available(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, audio=two_tones())
    set_stage_result(job, "speech", None)
    # 音声認識の結果（見本）を置く。発話区間はこちらを使い、note は付かない。
    set_stage_result(job, "speech", _speech_ok((0.0, 2.0), (3.0, 5.0)))
    result = run(job, FakeClassifier([one_hot(4)]))
    assert result["status"] == "ok", result["message"]
    found = metrics(result)
    assert found["voice.pause_ratio"]["value"] == pytest.approx(0.2)
    assert found["voice.pause_ratio"]["window"] == {"t0": 0.0, "t1": 5.0}
    for metric in found.values():
        assert FALLBACK_NOTE not in metric["quality"]["notes"]
    assert found["voice.emotion_dominant"]["value"] == "neutral"


def _speech_ok(*spans: tuple[float, float]) -> dict:
    base = json.loads(
        (repo_root() / "fixtures" / "job-synthetic" / "stages" / "speech" / "result.json").read_text()
    )
    base["segments"] = speech_result(*spans)["segments"]
    return base


def test_model_unavailable_keeps_pitch_and_pause(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, audio=two_tones())
    result = run(job, fail_load=True)
    assert result["status"] == "ok"
    found = metrics(result)
    assert found["voice.pitch_mean"]["value"] is not None
    assert found["voice.pause_ratio"]["value"] is not None
    emotion = found["voice.emotion_dominant"]
    assert emotion["value"] is None
    assert emotion["detail"] == {}
    assert any("モデルを使えなかった" in note for note in emotion["quality"]["notes"])
    assert not [s for s in result["segments"] if s["kind"] == "voice.emotion"]
    assert result["models"] == []


def test_unusable_model_output_leaves_emotion_empty(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, audio=two_tones())
    result = run(job, FakeClassifier([[0.0] * 9]))
    emotion = metrics(result)["voice.emotion_dominant"]
    assert emotion["value"] is None
    assert any("確率を得られませんでした" in note for note in emotion["quality"]["notes"])


def test_short_utterances_are_not_classified(tmp_path: Path) -> None:
    # 発話の合計は 3 秒以上だが、どれも 1 秒未満で、互いに離れている。
    audio = np.concatenate([np.concatenate([two_tones()[:8000], silence(2.0)]) for _ in range(6)])
    job = synthetic_job(tmp_path, audio=audio)
    set_stage_result(job, "speech", _speech_ok(*[(i * 2.5, i * 2.5 + 0.5) for i in range(6)]))
    fake = FakeClassifier([one_hot(3)])
    result = run(job, fake)
    assert result["status"] == "ok", result["message"]
    emotion = metrics(result)["voice.emotion_dominant"]
    assert emotion["value"] is None
    assert any("1 秒以上" in note for note in emotion["quality"]["notes"])
    assert fake.lengths == []


def test_pitch_is_null_when_voiced_frames_are_too_few(tmp_path: Path) -> None:
    rng = np.random.default_rng(0)
    noise = (rng.standard_normal(16000 * 4) * 0.2).astype(np.float32)
    job = synthetic_job(tmp_path, audio=noise)
    set_stage_result(job, "speech", _speech_ok((0.0, 4.0)))
    result = run(job, FakeClassifier([one_hot(4)]))
    pitch = metrics(result)["voice.pitch_mean"]
    assert pitch["value"] is None
    assert pitch["detail"] == {}
    assert any("1 秒分に満たない" in note for note in pitch["quality"]["notes"])


def test_octave_outliers_are_reported(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fd_voice import pitch as pitch_module

    real = pitch_module.estimate_f0

    def with_octave_jumps(samples, intervals):
        track = real(samples, intervals)
        f0 = track.f0.copy()
        voiced = np.flatnonzero(np.isfinite(f0))
        f0[voiced[:10]] *= 0.3
        return pitch_module.PitchTrack(track.t, f0)

    monkeypatch.setattr(pitch_module, "estimate_f0", with_octave_jumps)
    job = synthetic_job(tmp_path, audio=two_tones())
    result = run(job, FakeClassifier([one_hot(4)]))
    notes = metrics(result)["voice.pitch_mean"]["quality"]["notes"]
    assert any("オクターブ" in note for note in notes)


def test_no_audio_is_skipped(tmp_path: Path) -> None:
    result = run(synthetic_job(tmp_path), FakeClassifier([one_hot(4)]))
    assert (result["status"], result["reason"]) == ("skipped", "no_audio")


def test_too_little_speech_is_skipped(tmp_path: Path) -> None:
    short = np.concatenate([two_tones()[:32000], silence(3.0)])  # 発話 2 秒
    result = run(synthetic_job(tmp_path, audio=short), FakeClassifier([one_hot(4)]))
    assert (result["status"], result["reason"]) == ("skipped", "no_speech")
    silent = run(synthetic_job(tmp_path / "b", audio=silence(5.0)), FakeClassifier([one_hot(4)]))
    assert (silent["status"], silent["reason"]) == ("skipped", "no_speech")


def test_consent_is_required(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, scopes=("speech",), audio=two_tones())
    result = run(job, FakeClassifier([one_hot(4)]))
    assert (result["status"], result["reason"]) == ("skipped", "scope_missing")


def test_result_and_series_match_shared_json_schemas(tmp_path: Path) -> None:
    job = synthetic_job(tmp_path, audio=two_tones())
    result = run(job, FakeClassifier([one_hot(3), one_hot(7)]))
    assert result["status"] == "ok"
    assert validation_errors("stage-result", result) == []
    on_disk = json.loads((job / "stages" / "voice" / "result.json").read_text())
    assert validation_errors("stage-result", on_disk) == []
    artifact = next(a for a in result["artifacts"] if a["name"] == "voice.pitch")
    series = json.loads((job / "stages" / "voice" / artifact["path"]).read_text())
    assert validation_errors("timeseries", series) == []
    assert series["t"][1] - series["t"][0] <= 1 / 30 + 1e-9 and len(series["t"]) <= 20000
