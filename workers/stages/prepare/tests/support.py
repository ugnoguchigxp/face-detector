"""試験の補助。偽の推論器と、合成データから作る検出結果。"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
from fd_common.synthetic import Scenario, build_facetrack, default_scenario, write_manifest, write_pulse_video

from fd_prepare.types import Detectors, RawFace


class ScriptedFace:
    """呼ばれた順に、決めておいた顔のリストを返す偽の顔の推論器。"""

    def __init__(self, frames: list[list[RawFace]]) -> None:
        self.frames = frames
        self.calls = 0
        self.timestamps: list[int] = []

    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[RawFace]:
        self.timestamps.append(timestamp_ms)
        faces = self.frames[self.calls] if self.calls < len(self.frames) else []
        self.calls += 1
        return faces


class ScriptedPose:
    def __init__(self, frames: list[list[np.ndarray]] | None = None) -> None:
        self.frames = frames or []
        self.calls = 0
        self.timestamps: list[int] = []

    def detect(self, rgb: np.ndarray, timestamp_ms: int) -> list[np.ndarray]:
        self.timestamps.append(timestamp_ms)
        poses = self.frames[self.calls] if self.calls < len(self.frames) else []
        self.calls += 1
        return poses


def detectors(face: ScriptedFace, pose: ScriptedPose | None = None) -> Callable[[Path], Detectors]:
    def open_(_models_dir: Path) -> Detectors:
        return Detectors(face=face, pose=pose or ScriptedPose(), models=[])

    return open_


def raw_faces_from_scenario(scenario: Scenario) -> tuple[list[list[RawFace]], list[list[np.ndarray]]]:
    """台本どおりの検出結果（顔1人、肩つき）。"""
    arrays = build_facetrack(scenario)
    names = tuple(str(n) for n in arrays["blendshape_names"])
    faces, poses = [], []
    for i in range(arrays["t"].shape[0]):
        poses.append([arrays["shoulders"][i].copy()])
        if not arrays["present"][i]:
            faces.append([])
            continue
        faces.append(
            [
                RawFace(
                    landmarks=arrays["landmarks"][i].copy(),
                    blendshapes=arrays["blendshapes"][i].copy(),
                    blendshape_names=names,
                    matrix=arrays["head_matrix"][i].copy(),
                )
            ]
        )
    return faces, poses


def short_scenario(duration: float = 4.0) -> Scenario:
    """4 秒の台本: 1 秒ずつ 正面 → 右 → 上 → 顔なし。"""
    scenario = default_scenario()
    scenario.duration = duration
    t = scenario.t
    scenario.yaw = np.where((t >= 1) & (t < 2), 20.0, 0.0)
    scenario.pitch = np.where((t >= 2) & (t < 3), 15.0, 0.0)
    scenario.roll = np.where((t >= 1) & (t < 2), 10.0, 0.0)
    scenario.jaw_open = np.zeros_like(t)
    scenario.blink = np.zeros_like(t)
    scenario.present = t < 3.0
    return scenario


def make_job(
    tmp_path: Path,
    scenario: Scenario,
    *,
    hint: dict[str, float] | None = None,
    video: Path | None = None,
    models_dir: Path | None = None,
    speech: bool = False,
) -> Path:
    job_dir = tmp_path / "job"
    if video is None:
        video = tmp_path / "source.mp4"
        write_pulse_video(video, scenario)
    write_manifest(
        job_dir, video, ["speech"] if speech else ["vitals"], ["prepare", "speech" if speech else "vitals"]
    )
    manifest_path = job_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["subjectHint"] = hint
    if models_dir is not None:
        manifest["modelsDir"] = str(models_dir)
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    return job_dir


def box(x0: float, y0: float, x1: float, y1: float) -> np.ndarray:
    return np.array([x0, y0, x1, y1], dtype=np.float32)


def boxes(*items: np.ndarray) -> np.ndarray:
    return np.array(items, dtype=np.float32).reshape(-1, 4)
