"""実際のモデル（MediaPipe）を動かす試験。`bun scripts/wp-check.ts P1 --heavy` で、排他ロックの中で実行する。

重みは data/models/prepare に無ければダウンロードされる（初回は時間がかかる）。
sample の試験は data/samples/self.mp4（契約書の台本どおりに撮った動画）が必要で、無ければ実行されない。
"""

from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.prepare import PrepareData, load_prepare
from fd_common.synthetic import SAMPLE_RATE, read_wav
from fd_common.testing import run_main
from support import make_job, short_scenario

from fd_prepare.__main__ import main

pytestmark = pytest.mark.heavy

MODELS = repo_root() / "data" / "models"
FIXTURE_VIDEO = repo_root() / "fixtures" / "video" / "testsrc-2s.mp4"


def test_real_models_load_and_report_no_face_in_a_video_without_people(tmp_path: Path) -> None:
    job_dir = make_job(tmp_path, short_scenario(), video=FIXTURE_VIDEO, models_dir=MODELS)
    result = run_main("prepare", main, job_dir)
    assert (result["status"], result["reason"]) == ("skipped", "no_face")
    assert [m["name"] for m in result["models"]] == [
        "MediaPipe Face Landmarker (float16)",
        "MediaPipe Pose Landmarker lite (float16)",
    ]
    assert not (job_dir / "stages" / "prepare" / "audio.wav").exists()
    assert (job_dir / "stages" / "prepare" / "meta.json").is_file()


def first_time(data: PrepareData, mask: np.ndarray, after: float = -1.0) -> float:
    """after より後で、mask が最初に True になる時刻。無ければ失敗させる。"""
    found = np.flatnonzero(mask & (data.t > after))
    assert len(found), "条件を満たす区間が見つかりません"
    return float(data.t[found[0]])


@pytest.fixture(scope="module")
def sample_prepare(tmp_path_factory: pytest.TempPathFactory) -> tuple[PrepareData, dict]:
    sample = repo_root() / "data" / "samples" / "self.mp4"
    if not sample.is_file():
        pytest.skip("data/samples/self.mp4 がありません")
    tmp_path = tmp_path_factory.mktemp("sample")
    job_dir = make_job(tmp_path, short_scenario(), video=sample, models_dir=MODELS, speech=True)
    result = run_main("prepare", main, job_dir)
    assert (result["status"], result["reason"]) == ("ok", None), result["message"]
    return load_prepare(job_dir / "stages" / "prepare"), result


@pytest.mark.sample
def test_sample_subject_is_detected_in_most_frames(sample_prepare: tuple[PrepareData, dict]) -> None:
    data, _ = sample_prepare
    assert data.meta["subjectPresentRatio"] >= 0.9
    assert validation_errors("prepare-meta", data.meta) == []


@pytest.mark.sample
def test_sample_follows_the_script_order(sample_prepare: tuple[PrepareData, dict]) -> None:
    """台本 2〜8 の順に、向き・傾き・片目の瞬きが現れる。"""
    data, _ = sample_prepare
    yaw, pitch, roll = data.head_euler[:, 0], data.head_euler[:, 1], data.head_euler[:, 2]
    with np.errstate(invalid="ignore"):
        # 2: 自分の右 = 画面の左 = yaw 負。3: 自分の左 = yaw 正。
        right = first_time(data, yaw <= -15)
        left = first_time(data, yaw >= 15, after=right)
        # 4: 上 = pitch 正。5: 下 = pitch 負。
        up = first_time(data, pitch >= 10, after=left)
        down = first_time(data, pitch <= -10, after=up)
        # 6: 自分の右肩へ傾ける。右肩は画面の左にあるので、頭の上は画面の左へ倒れる = 反時計回り = roll 負。
        tilt = first_time(data, roll <= -8, after=down)
        # 7: 右目だけ閉じる。8: 左目だけ閉じる。
        right_eye = first_time(
            data, (data.bs("eyeBlinkRight") > 0.5) & (data.bs("eyeBlinkLeft") < 0.3), after=tilt
        )
        left_eye = first_time(
            data, (data.bs("eyeBlinkLeft") > 0.5) & (data.bs("eyeBlinkRight") < 0.3), after=right_eye
        )
    assert right < left < up < down < tilt < right_eye < left_eye


@pytest.mark.sample
def test_sample_audio_length_matches_the_video(sample_prepare: tuple[PrepareData, dict]) -> None:
    data, _ = sample_prepare
    assert data.audio_path is not None
    assert abs(len(read_wav(data.audio_path)) / SAMPLE_RATE - data.meta["durationSec"]) <= 0.1
