"""合成のジョブを作る補助。"""

from __future__ import annotations

from collections.abc import Callable
from contextlib import nullcontext
from pathlib import Path

import numpy as np
from fd_common.stage import execute_stage
from fd_common.synthetic import SAMPLE_RATE, Scenario, jaw_from_audio
from fd_common.testing import synthetic_job

import fd_lipsync.__main__ as stage
from fd_lipsync.vsr import ModelUnavailable, Recognizer


def burst_audio(duration: float, seed: int, bursts: list[tuple[float, float]] | None = None) -> np.ndarray:
    """無音の中に、雑音の塊（発話の代わり）を置いた音声。bursts を省くと乱数で決める。"""
    rng = np.random.default_rng(seed)
    track = np.zeros(round(duration * SAMPLE_RATE), dtype=np.float32)
    if bursts is None:
        bursts, cursor = [], 1.0
        while cursor < duration - 2.0:
            length = float(rng.uniform(0.4, 1.2))
            bursts.append((cursor, cursor + length))
            cursor += length + float(rng.uniform(0.4, 1.5))
    for t0, t1 in bursts:
        a, b = round(t0 * SAMPLE_RATE), round(t1 * SAMPLE_RATE)
        # 音節のような不規則な強弱（口が発話中ずっと動くように。周期的だと相関が周期ごとに高くなる）。
        knots = np.linspace(0.0, (b - a) / SAMPLE_RATE, max(3, round((b - a) / SAMPLE_RATE * 8)))
        syllable = np.interp(np.arange(b - a) / SAMPLE_RATE, knots, rng.uniform(0.05, 1.0, knots.shape[0]))
        shape = np.hanning(b - a) ** 0.25 * syllable
        track[a:b] = (rng.normal(0.0, 0.2, b - a) * shape).astype(np.float32)
    return track


def delay(track: np.ndarray, seconds: float) -> np.ndarray:
    """音声を seconds だけ遅らせる（負なら進める）。長さは変えない。"""
    shift = round(seconds * SAMPLE_RATE)
    out = np.zeros_like(track)
    if shift >= 0:
        out[shift:] = track[: track.shape[0] - shift]
    else:
        out[:shift] = track[-shift:]
    return out


def scenario_for(
    duration: float,
    jaw: np.ndarray | None = None,
    present: np.ndarray | None = None,
    px_per_mm: float = 2.0,
) -> Scenario:
    scenario = Scenario(duration=duration, px_per_mm=px_per_mm)
    n = scenario.t.shape[0]
    scenario.yaw = np.zeros(n)
    scenario.pitch = np.zeros(n)
    scenario.roll = np.zeros(n)
    scenario.blink = np.zeros(n)
    scenario.jaw_open = np.zeros(n) if jaw is None else jaw_from_audio(jaw, scenario)
    scenario.present = np.ones(n, dtype=bool) if present is None else present
    return scenario


def make_job(
    tmp_path: Path,
    *,
    duration: float = 40.0,
    mouth_audio: np.ndarray | None,
    audio: np.ndarray | None,
    language: str = "en",
    present: np.ndarray | None = None,
    scopes: tuple[str, ...] = ("speech",),
    px_per_mm: float = 2.0,
    video: bool = False,
) -> Path:
    """mouth_audio（口を動かす元の音声）と audio（prepare に置く音声）を別々に決められる。"""
    scenario = scenario_for(duration, mouth_audio, present, px_per_mm)
    return synthetic_job(
        tmp_path, scopes=scopes, scenario=scenario, audio=audio, language=language, video=video
    )


def metric(result: dict, key: str) -> dict:
    return next(m for m in result["metrics"] if m["key"] == key)


def speech_result(language: str | None, utterances: list[tuple[float, float, str]]) -> dict:
    """音声認識の result.json（読み取りに必要な部分だけ）。"""
    metrics = [] if language is None else [{"key": "speech.language", "value": language}]
    segments = [{"kind": "speech.utterance", "t0": a, "t1": b, "label": text} for a, b, text in utterances]
    return {"status": "ok", "metrics": metrics, "segments": segments}


def unavailable(_: Path) -> Recognizer:
    raise ModelUnavailable("test")


def run_stage(job: Path, load: Callable[[Path], Recognizer] = unavailable) -> dict:
    """段階を実行する。重い推論の排他は使わず、モデルは load で差し替える（既定は使えない）。"""
    return execute_stage(
        "lipsync",
        lambda ctx: stage.analyse(ctx, load, nullcontext),
        job,
        progress_sink=lambda *_: None,
    )
