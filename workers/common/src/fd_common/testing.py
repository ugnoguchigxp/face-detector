"""段階の試験で使う補助（契約 §11）。"""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import numpy as np

from fd_common.contract import contract, repo_root
from fd_common.stage import StageContext, execute_stage
from fd_common.synthetic import (
    Scenario,
    default_scenario,
    write_manifest,
    write_prepare,
    write_pulse_video,
)

ANALYSIS_SCOPES = ("vitals", "appearance", "ethnicity", "expression", "speech", "faceparts")


def plan_stages(scopes: Sequence[str]) -> list[str]:
    """同意項目から実行する段階を求める（TypeScript の planStages と同じ規則）。"""
    if not any(scope in ANALYSIS_SCOPES for scope in scopes):
        return []
    definitions = contract()["stageDefinitions"]
    return [
        stage
        for stage in contract()["stages"]
        if all(scope in scopes for scope in definitions[stage]["requires"])
    ]


def synthetic_job(
    tmp_path: Path,
    *,
    scopes: Sequence[str] = ANALYSIS_SCOPES,
    scenario: Scenario | None = None,
    audio: np.ndarray | None = None,
    video: bool = False,
    language: str = "auto",
) -> Path:
    """合成の前処理出力を持つジョブのディレクトリを作って返す。

    scenario を省略すると既定の台本（20 秒。`fd_common.synthetic.default_scenario`）。
    audio を渡すと `audio.wav` も書く。video=True で、台本に対応する動画（肌色の矩形）も書く。
    """
    scenario = scenario or default_scenario()
    job_dir = tmp_path / "job"
    video_path = tmp_path / "source.mp4"
    if video:
        write_pulse_video(video_path, scenario)
    write_manifest(job_dir, video_path, list(scopes), plan_stages(scopes), language)
    write_prepare(job_dir / "stages" / "prepare", scenario, audio)
    return job_dir


def fixture_job(tmp_path: Path) -> Path:
    """`fixtures/job-synthetic`（全段階の結果が揃ったジョブ）を写して返す。パスは写した先に直してある。"""
    source = repo_root() / "fixtures" / "job-synthetic"
    job_dir = tmp_path / "job"
    shutil.copytree(source, job_dir)
    manifest_path = job_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["jobDir"] = str(job_dir)
    manifest["dataDir"] = str(tmp_path)
    manifest["modelsDir"] = str(tmp_path / "models")
    manifest["videoPath"] = str(repo_root() / "fixtures" / "video" / "pulse-72bpm-20s.mp4")
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    return job_dir


def set_stage_result(job_dir: Path, stage: str, result: dict[str, Any] | None) -> None:
    """他の段階の result.json を置く（None で消す）。依存する入力の有無を試すために使う。"""
    path = job_dir / "stages" / stage / "result.json"
    if result is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")


def run_main(stage: str, main: Callable[[StageContext], None], job_dir: Path) -> dict[str, Any]:
    """試験から段階を実行し、結果（result.json と同じ内容）を返す。進捗は捨てる。"""
    return execute_stage(stage, main, job_dir, progress_sink=lambda _progress, _note: None)
