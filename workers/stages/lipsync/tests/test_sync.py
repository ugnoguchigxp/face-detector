from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import validation_errors
from helpers import burst_audio, delay, make_job, metric, run_stage

DURATION = 60.0


def run(tmp_path: Path, shift: float, mouth_seed: int = 1, audio_seed: int | None = None) -> dict:
    base = burst_audio(DURATION, mouth_seed)
    heard = base if audio_seed is None else burst_audio(DURATION, audio_seed)
    if audio_seed is None:
        heard = delay(base, shift)
    job = make_job(tmp_path, duration=DURATION, mouth_audio=base, audio=heard)
    return run_stage(job)


def test_in_sync_offset_is_zero_with_high_confidence(tmp_path: Path) -> None:
    result = run(tmp_path, 0.0)
    assert result["status"] == "ok"
    offset, confidence = metric(result, "lipsync.av_offset"), metric(result, "lipsync.sync_confidence")
    assert abs(offset["value"]) <= 40
    assert confidence["value"] >= 0.7


@pytest.mark.parametrize("shift", [0.2, -0.2])
def test_known_audio_delay_gives_signed_offset(tmp_path: Path, shift: float) -> None:
    result = run(tmp_path, shift)
    offset = metric(result, "lipsync.av_offset")["value"]
    assert abs(offset - shift * 1000) <= 40, offset
    assert metric(result, "lipsync.sync_confidence")["value"] >= 0.7


def test_unrelated_mouth_and_audio_has_low_confidence(tmp_path: Path) -> None:
    result = run(tmp_path, 0.0, mouth_seed=3, audio_seed=7)
    assert metric(result, "lipsync.sync_confidence")["value"] <= 0.3


def test_result_and_timeseries_match_shared_schema(tmp_path: Path) -> None:
    import json

    result = run(tmp_path, 0.0)
    assert validation_errors("stage-result", result) == []
    artifact = next(a for a in result["artifacts"] if a["name"] == "lipsync.mouth_audio")
    series = json.loads((tmp_path / "job" / "stages" / "lipsync" / artifact["path"]).read_text())
    assert validation_errors("timeseries", series) == []
    assert set(series["series"]) == {"mouth", "audio"}
    assert np.isfinite([v for v in series["series"]["mouth"] if v is not None]).all()
