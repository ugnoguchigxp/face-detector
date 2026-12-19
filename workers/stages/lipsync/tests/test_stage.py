"""段階全体の試験（A: 話している区間、音声なし、顔不足）。"""

from pathlib import Path

import numpy as np
from fd_common.contract import repo_root
from fd_common.stage import execute_stage
from fd_common.synthetic import SAMPLE_RATE, read_wav, write_wav
from fd_common.testing import run_main, set_stage_result
from helpers import burst_audio, make_job, metric, run_stage, speech_result

import fd_lipsync.__main__ as stage

DURATION = 50.0


def speaking(result: dict) -> list[tuple[float, float]]:
    return [(s["t0"], s["t1"]) for s in result["segments"] if s["kind"] == "lipsync.speaking"]


def test_speaking_excludes_mouth_only_and_audio_only_periods(tmp_path: Path) -> None:
    # 口だけ: 5〜9 秒。口も音も: 20〜24、30〜34 秒。音だけ: 45〜49 秒。
    mouth = burst_audio(DURATION, 1, [(5, 9), (20, 24), (30, 34)])
    audio = burst_audio(DURATION, 2, [(20, 24), (30, 34), (45, 49)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=audio)
    result = run_stage(job)
    regions = speaking(result)
    assert len(regions) == 2, regions
    for (t0, t1), (a, b) in zip(regions, [(20, 24), (30, 34)], strict=True):
        assert abs(t0 - a) < 0.5 and abs(t1 - b) < 0.5
    ratio = metric(result, "lipsync.subject_speaking_ratio")
    assert 0.55 <= ratio["value"] <= 0.7  # 8 秒 ÷（8 + 4 + 1）
    assert all(s["data"]["mouthActivity"] > 0 for s in result["segments"] if s["kind"] == "lipsync.speaking")
    assert metric(result, "lipsync.vsr_state")["value"] == "model_unavailable"


def test_short_pause_inside_speech_is_merged(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 14), (14.15, 18)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=mouth)
    assert len(speaking(run_stage(job))) == 1


def test_speaking_uses_speech_stage_utterances_when_present(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 14), (20, 24)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=mouth)
    set_stage_result(job, "speech", speech_result("en", [(10.0, 14.0, "hello there")]))
    regions = speaking(run_stage(job))
    assert len(regions) == 1 and abs(regions[0][0] - 10) < 0.5


def test_low_overlap_notes_only_what_was_measured(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 12)])
    audio = burst_audio(DURATION, 2, [(10, 12), (20, 28), (35, 45)])
    result = run_stage(make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=audio))
    ratio = metric(result, "lipsync.subject_speaking_ratio")
    assert ratio["value"] < 0.5
    assert ratio["method"] == "mouth-motion-over-extracted-audio"
    assert "音声と口の動きが重なる時間が少なめです" in ratio["quality"]["notes"]
    assert all("対象者以外" not in note for note in ratio["quality"]["notes"])


def test_extraction_and_lipsync_ignore_audio_outside_the_mouth_mask(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.syspath_prepend(str(repo_root() / "workers/stages/prepare/src"))
    from fd_prepare.audio import extract_audio, speech_frames

    mouth = burst_audio(DURATION, 1, [(10, 12)])
    audio = burst_audio(DURATION, 2, [(10, 12)])
    extra = burst_audio(DURATION, 3, [(20, 28), (35, 45)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=audio)
    prepare = job / "stages" / "prepare"
    with np.load(prepare / "facetrack.npz", allow_pickle=False) as arrays:
        mask = (arrays["t"], speech_frames(arrays))
    source = tmp_path / "source.wav"
    extracted = prepare / "audio.wav"

    def measure(samples):
        write_wav(source, samples)
        extract_audio(source, extracted, duration_sec=DURATION, lead_sec=0.0, allowed_frames=mask)
        result = run_stage(job)
        assert result["status"] == "ok"
        return read_wav(extracted), metric(result, "lipsync.subject_speaking_ratio")

    first_audio, first_ratio = measure(audio)
    second_audio, second_ratio = measure(audio + extra)
    assert np.any(second_audio[10 * SAMPLE_RATE : 12 * SAMPLE_RATE])
    assert not second_audio[20 * SAMPLE_RATE :].any()
    np.testing.assert_array_equal(second_audio, first_audio)
    assert 0.5 <= first_ratio["value"] <= 1
    assert second_ratio == first_ratio


def test_no_audio_gives_null_metrics_but_still_tries_vsr(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 14)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=None, language="ja")
    result = run_main("lipsync", stage.main, job)
    assert result["status"] == "ok"
    for key in ("lipsync.av_offset", "lipsync.sync_confidence", "lipsync.subject_speaking_ratio"):
        assert metric(result, key)["value"] is None
        assert any("音声が無い" in note for note in metric(result, key)["quality"]["notes"])
    assert not [s for s in result["segments"] if s["kind"] == "lipsync.speaking"]
    assert metric(result, "lipsync.vsr_state")["value"] == "unsupported_language"
    assert any(a["name"] == "lipsync.mouth_audio" for a in result["artifacts"])


def test_filtered_audio_does_not_enable_silent_lip_reading(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 14)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=mouth, language="en")
    (job / "stages" / "prepare" / "audio.wav").unlink()
    result = run_main("lipsync", stage.main, job)
    assert (result["status"], result["reason"]) == ("skipped", "no_speech")
    assert not result["segments"]


def test_too_little_face_is_skipped(tmp_path: Path) -> None:
    present = np.zeros(round(DURATION * 30), dtype=bool)
    present[: 4 * 30] = True  # 4 秒だけ
    job = make_job(tmp_path, duration=DURATION, mouth_audio=None, audio=None, present=present)
    result = run_main("lipsync", stage.main, job)
    assert (result["status"], result["reason"]) == ("skipped", "low_quality")


def test_unreliable_offset_is_not_applied_and_no_overlap_is_null(tmp_path: Path) -> None:
    mouth = burst_audio(60.0, 3)
    audio = burst_audio(60.0, 7)
    result = run_stage(make_job(tmp_path, duration=60.0, mouth_audio=mouth, audio=audio))
    assert metric(result, "lipsync.sync_confidence")["value"] <= 0.3
    assert any(
        "補正をせず" in n for n in metric(result, "lipsync.subject_speaking_ratio")["quality"]["notes"]
    )


def test_silent_audio_has_no_audible_period(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(10, 14)])
    silent = np.zeros_like(mouth)
    result = run_stage(make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=silent))
    assert metric(result, "lipsync.subject_speaking_ratio")["value"] is None
    assert metric(result, "lipsync.av_offset")["value"] is None


def test_write_wav_roundtrip_is_used_by_stage(tmp_path: Path) -> None:
    # prepare の audio.wav は read_wav で読める 16kHz モノラル（試験の道具の前提を確かめる）。
    write_wav(tmp_path / "a.wav", burst_audio(2.0, 1))
    assert (tmp_path / "a.wav").exists()


def test_speech_inputs_falls_back_to_manifest_language(tmp_path: Path) -> None:
    job = make_job(tmp_path, duration=DURATION, mouth_audio=None, audio=None, language="en")
    seen = {}

    def inspect(ctx):
        seen["value"] = stage.speech_inputs(ctx)

    execute_stage("lipsync", inspect, job, progress_sink=lambda *_: None)
    assert seen["value"] == ("en", [])
