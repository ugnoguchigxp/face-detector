"""B: 読唇の状態の判定と実行。"""

import json
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import validation_errors
from fd_common.testing import set_stage_result
from helpers import burst_audio, make_job, metric, run_stage, speech_result

import fd_lipsync.__main__ as stage
from fd_lipsync import vsr
from fd_lipsync.speaking import SpeakingRegion

DURATION = 20.0
SENTENCE = "the quick brown fox"


class FakeRecognizer:
    model_info = (("fake-vsr", "0", "n/a", "tests"),)

    def __init__(self) -> None:
        self.shapes: list[tuple[int, ...]] = []

    def recognize(self, frames: np.ndarray) -> tuple[str, float | None]:
        self.shapes.append(frames.shape)
        return "The quick brown dog", 0.9


def vsr_result(tmp_path: Path, **kwargs) -> dict:
    mouth = burst_audio(DURATION, 1, [(5, 9), (12, 16)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=mouth, **kwargs)
    return job, mouth


def utterance_count(result: dict) -> int:
    return len([s for s in result["segments"] if s["kind"] == "lipsync.utterance"])


def test_japanese_is_unsupported_and_has_no_utterance(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, language="ja")
    result = run_stage(job)
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "unsupported_language"
    assert utterance_count(result) == 0
    assert any("実験的" in note for note in state["quality"]["notes"])


def test_language_from_speech_stage_wins_over_manifest(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, language="en")
    set_stage_result(job, "speech", speech_result("ja", []))
    assert metric(run_stage(job), "lipsync.vsr_state")["value"] == "unsupported_language"


def test_unknown_language_is_not_attempted(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, language="auto")
    assert metric(run_stage(job), "lipsync.vsr_state")["value"] == "unsupported_language"


def test_small_mouth_is_low_quality(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, px_per_mm=1.0)  # 両目の間隔 63 画素
    result = run_stage(job, lambda _: FakeRecognizer())
    assert metric(result, "lipsync.vsr_state")["value"] == "low_quality"
    assert utterance_count(result) == 0


def test_weights_missing_is_model_unavailable(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path)
    result = run_stage(job)
    assert metric(result, "lipsync.vsr_state")["value"] == "model_unavailable"
    assert utterance_count(result) == 0
    assert result["models"] == []


def test_no_speaking_region_leaves_state_null(tmp_path: Path) -> None:
    job = make_job(tmp_path, duration=DURATION, mouth_audio=None, audio=burst_audio(DURATION, 1))
    state = metric(run_stage(job), "lipsync.vsr_state")
    assert state["value"] is None
    assert state["quality"]["notes"]


def test_ok_runs_each_speaking_region_and_compares_with_asr(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, video=True)
    set_stage_result(job, "speech", speech_result("en", [(5.0, 9.0, SENTENCE), (12.0, 16.0, SENTENCE)]))
    recognizer = FakeRecognizer()
    result = run_stage(job, lambda _: recognizer)
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "ok"
    assert state["detail"]["werVsAsr"] == pytest.approx(0.25)  # 4 語中 1 語が違う
    assert state["detail"]["comparedWords"] == 8
    sentences = [s for s in result["segments"] if s["kind"] == "lipsync.utterance"]
    assert [s["label"] for s in sentences] == ["The quick brown dog"] * 2
    assert all(s["data"] == {"language": "en"} and s["confidence"] == 0.9 for s in sentences)
    assert len(recognizer.shapes) == 2 and all(shape[1:] == (1, 88, 88) for shape in recognizer.shapes)
    assert abs(recognizer.shapes[0][0] - 100) <= 3  # 約 4 秒 × 25fps
    assert result["models"][0]["name"] == "fake-vsr"
    assert validation_errors("stage-result", result) == []


def test_ok_without_asr_has_no_error_rate(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, video=True)
    result = run_stage(job, lambda _: FakeRecognizer())
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "ok" and state["detail"]["werVsAsr"] is None


def test_sentences_with_low_or_unknown_confidence_are_not_reported(tmp_path: Path) -> None:
    # このモデルは口が写っていなくても英文を作る。信頼度の低い文は、結果にも語誤り率にも入れない。
    class Unsure(FakeRecognizer):
        def __init__(self, confidences: list[float | None]) -> None:
            super().__init__()
            self.confidences = confidences

        def recognize(self, frames: np.ndarray) -> tuple[str, float | None]:
            self.shapes.append(frames.shape)
            return "I AM GOING TO TALK ABOUT THAT", self.confidences[len(self.shapes) - 1]

    job, _ = vsr_result(tmp_path, video=True)
    set_stage_result(job, "speech", speech_result("en", [(5.0, 9.0, SENTENCE), (12.0, 16.0, SENTENCE)]))
    result = run_stage(job, lambda _: Unsure([0.18, None]))
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "low_quality"
    assert utterance_count(result) == 0
    assert state["detail"]["werVsAsr"] is None
    assert any("2 個の区間" in note for note in state["quality"]["notes"])
    assert "TALK" not in str(result)

    job2, _ = vsr_result(tmp_path / "second", video=True)
    result = run_stage(job2, lambda _: Unsure([0.18, 0.8]))
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "ok"
    assert utterance_count(result) == 1
    assert any("1 個の区間" in note for note in state["quality"]["notes"])


def test_empty_output_is_not_registered(tmp_path: Path) -> None:
    class Silent(FakeRecognizer):
        def recognize(self, frames: np.ndarray) -> tuple[str, float | None]:
            return "  ", None

    job, _ = vsr_result(tmp_path, video=True)
    result = run_stage(job, lambda _: Silent())
    # 文が1つも読めなかったときは「読めた」にしない。
    assert utterance_count(result) == 0 and metric(result, "lipsync.vsr_state")["value"] == "low_quality"


def test_without_audio_vsr_uses_mouth_only_regions(tmp_path: Path) -> None:
    mouth = burst_audio(DURATION, 1, [(5, 9)])
    job = make_job(tmp_path, duration=DURATION, mouth_audio=mouth, audio=None, language="en", video=True)
    recognizer = FakeRecognizer()
    result = run_stage(job, lambda _: recognizer)
    assert metric(result, "lipsync.av_offset")["value"] is None
    assert metric(result, "lipsync.vsr_state")["value"] == "ok"
    assert len(recognizer.shapes) == 1
    assert not [s for s in result["segments"] if s["kind"] == "lipsync.speaking"]


def test_profile_view_is_low_quality(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path)
    arrays = dict(np.load(job / "stages" / "prepare" / "facetrack.npz"))
    arrays["head_euler"][:, 0] = 35.0
    np.savez_compressed(job / "stages" / "prepare" / "facetrack.npz", **arrays)
    assert metric(run_stage(job, lambda _: FakeRecognizer()), "lipsync.vsr_state")["value"] == "low_quality"


def test_unreadable_video_region_is_reported_not_invented(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, video=True)
    arrays = dict(np.load(job / "stages" / "prepare" / "facetrack.npz"))
    arrays["landmarks"][:, 61, :] = np.nan  # 口の端の点が取れない
    np.savez_compressed(job / "stages" / "prepare" / "facetrack.npz", **arrays)
    result = run_stage(job, lambda _: FakeRecognizer())
    state = metric(result, "lipsync.vsr_state")
    assert utterance_count(result) == 0
    assert any("読唇できません" in note for note in state["quality"]["notes"])


def test_word_error_rate() -> None:
    assert vsr.word_error_rate("the quick brown fox", "The quick, brown dog!") == (1, 4)
    assert vsr.word_error_rate("a b c", "") == (3, 3)
    assert vsr.word_error_rate("", "x y") == (2, 0)
    assert vsr.word_error_rate("one two three", "one three") == (1, 3)
    assert vsr.corpus_wer([("a b", "a c"), ("c d", "c d")]) == (0.25, 4)
    assert vsr.corpus_wer([("", "x")]) == (None, 0)


def test_asr_text_for_picks_overlapping_utterances() -> None:
    utterances = [(0.0, 2.0, "before"), (5.0, 6.0, "inside"), (8.5, 12.0, "edge"), (20.0, 21.0, "far")]
    assert vsr.asr_text_for((4.0, 9.0), utterances) == "inside"
    assert vsr.asr_text_for((5.0, 6.5), utterances) == "inside"
    assert vsr.asr_text_for((30.0, 31.0), utterances) == ""


def test_judge_reports_each_reason() -> None:
    region = [SpeakingRegion(0.0, 1.0, 0.1)]
    assert vsr.judge("en", region, 100.0, 0.9) == (None, [])
    assert vsr.judge(None, region, 100.0, 0.9)[0] == "unsupported_language"
    assert vsr.judge("en", [], 100.0, 0.9)[0] == "no_speaking"
    assert vsr.judge("en", region, 79.0, 0.9)[0] == "low_quality"
    assert vsr.judge("en", region, None, 0.9)[0] == "low_quality"
    assert vsr.judge("en", region, 100.0, 0.69)[0] == "low_quality"
    assert vsr.judge("en", region, 100.0, None)[0] == "low_quality"


def test_load_recognizer_reports_unavailable_when_weights_cannot_be_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import fd_lipsync.model_vsr as model

    def unavailable(_: Path) -> Path:
        raise vsr.ModelUnavailable("重みが無い")

    monkeypatch.setattr(model, "ensure_weights", unavailable)
    with pytest.raises(vsr.ModelUnavailable, match="重みが無い"):
        stage.load_recognizer(tmp_path)

    def broken(_: Path) -> Path:
        raise RuntimeError("boom")

    monkeypatch.setattr(model, "ensure_weights", broken)
    with pytest.raises(vsr.ModelUnavailable, match="読み込めませんでした"):
        stage.load_recognizer(tmp_path)


def test_result_json_written_by_run_stage_is_valid(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path, language="ja")
    run_stage(job)
    written = json.loads((job / "stages" / "lipsync" / "result.json").read_text(encoding="utf-8"))
    assert validation_errors("stage-result", written) == []


def test_helpers_without_data(tmp_path: Path) -> None:
    from fd_lipsync.__main__ import face_seconds

    assert face_seconds(np.array([0.0]), np.array([True])) == 0.0
    job, _ = vsr_result(tmp_path)
    seen = {}

    def inspect(ctx):
        prep = ctx.prepare()
        seen["frontal"] = vsr.frontal_ratio(prep, [])
        seen["eye"] = vsr.eye_distance_px(prep, [SpeakingRegion(500.0, 501.0, 0.1)])

    from fd_common.stage import execute_stage

    execute_stage("lipsync", inspect, job, progress_sink=lambda *_: None)
    assert seen == {"frontal": None, "eye": None}


def test_read_roi_returns_none_when_frames_cannot_be_decoded(tmp_path: Path) -> None:
    job, _ = vsr_result(tmp_path)
    seen = {}

    def inspect(ctx):
        seen["roi"] = vsr.read_roi(
            ctx.prepare(), tmp_path / "none.mp4", SpeakingRegion(5.0, 6.0, 0.1), lambda *_: iter(())
        )

    from fd_common.stage import execute_stage

    execute_stage("lipsync", inspect, job, progress_sink=lambda *_: None)
    assert seen["roi"] is None
