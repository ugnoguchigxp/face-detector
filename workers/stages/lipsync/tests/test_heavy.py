"""実際の重みでの読唇。`--heavy` のときだけ動く（重みが無ければ取得する。約 1GB）。"""

from pathlib import Path

import numpy as np
import pytest
from fd_common.heavy import heavy_lock
from fd_common.stage import execute_stage
from helpers import burst_audio, make_job, metric

import fd_lipsync.__main__ as stage
from fd_lipsync.crop import normalize_frames

MODELS_DIR = Path(__file__).resolve().parents[4] / "data" / "models" / "lipsync"


@pytest.mark.heavy
def test_real_model_runs_on_a_mouth_clip_and_returns_text_with_confidence() -> None:
    from fd_lipsync.model_vsr import AutoAvsr

    rng = np.random.default_rng(0)
    clip = rng.integers(60, 200, size=(50, 96, 96)).astype(np.uint8)
    with heavy_lock():
        recognizer = AutoAvsr(MODELS_DIR)
        text, confidence = recognizer.recognize(normalize_frames(clip))
    assert isinstance(text, str)
    assert confidence is not None and 0.0 <= confidence <= 1.0


@pytest.mark.heavy
def test_real_model_rejects_synthetic_rectangle_without_readable_speech(tmp_path: Path) -> None:
    mouth = burst_audio(15.0, 1, [(4, 8), (9, 13)])
    job = make_job(tmp_path, duration=15.0, mouth_audio=mouth, audio=mouth, video=True)
    # manifest の modelsDir は合成の置き場。実際の重みの置き場に向ける。
    result = execute_stage(
        "lipsync",
        lambda ctx: stage.analyse(ctx, lambda _: stage.load_recognizer(MODELS_DIR)),
        job,
        progress_sink=lambda *_: None,
    )
    assert result["status"] == "ok"
    state = metric(result, "lipsync.vsr_state")
    assert state["value"] == "low_quality"
    assert state["method"] == "auto-avsr"
    assert state["quality"]["notes"]
    assert state["detail"]["werVsAsr"] is None
    assert not any(s["kind"] == "lipsync.utterance" for s in result["segments"])
    assert result["models"][0]["name"] == "auto-avsr-vsr"


@pytest.mark.heavy
@pytest.mark.sample
def test_known_english_mouth_clip_matches_reference() -> None:
    """同意済みの口元の切り出しと正解文。空の出力や低信頼度は失敗とする。"""
    from fd_lipsync.model_vsr import AutoAvsr
    from fd_lipsync.vsr import MIN_SENTENCE_CONFIDENCE, word_error_rate

    sample = MODELS_DIR.parents[1] / "samples" / "mouth-en.npy"
    if not sample.exists():
        pytest.skip("data/samples/mouth-en.npy がありません")
    reference = sample.with_suffix(".txt").read_text(encoding="utf-8").strip()
    clip = np.load(sample, allow_pickle=False)
    assert clip.dtype == np.uint8 and clip.ndim == 3 and clip.shape[1:] == (96, 96)
    with heavy_lock():
        text, confidence = AutoAvsr(MODELS_DIR).recognize(normalize_frames(clip))
    assert confidence is not None and confidence >= MIN_SENTENCE_CONFIDENCE
    errors, words = word_error_rate(reference, text)
    assert words > 0 and errors == 0
