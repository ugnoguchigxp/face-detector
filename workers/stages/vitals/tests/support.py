"""試験で使う合成データ。"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import av
import numpy as np
from fd_common.synthetic import Scenario, default_scenario, face_region

FS = 30.0


def scenario_of(duration: float, *, fps: float = 30.0, present: bool = True) -> Scenario:
    """既定の台本（正面で静止）を、指定の長さ・fps に作り直す。瞬目は無し。"""
    count = round(duration * fps)
    zeros = np.zeros(count)
    base = default_scenario()
    return replace(
        base,
        duration=duration,
        fps=fps,
        yaw=zeros.copy(),
        pitch=zeros.copy(),
        roll=zeros.copy(),
        jaw_open=zeros.copy(),
        blink=zeros.copy(),
        present=np.full(count, present),
    )


def synthetic_rgb(
    seconds: float,
    *,
    hz: float = 1.2,
    noise: float = 0.0,
    drift: float = 0.03,
    seed: int = 0,
    fs: float = FS,
) -> tuple[np.ndarray, np.ndarray]:
    """肌色の RGB の列: 微小な脈の変動 + 雑音 + ゆっくりした明るさの変化。返り値は (時刻, [N, 3])。"""
    rng = np.random.default_rng(seed)
    t = np.arange(round(seconds * fs)) / fs
    base = np.array([200.0, 150.0, 125.0])
    pulse = np.sin(2 * np.pi * hz * t)[:, None] * np.array([0.6, 1.5, 0.4])
    brightness = 1.0 + drift * np.sin(2 * np.pi * 0.05 * t + 1.0)
    rgb = (base + pulse) * brightness[:, None] + rng.normal(0.0, noise, size=(t.size, 3))
    return t, rgb


def write_noise_video(path: Path, scenario: Scenario, *, sigma: float = 1.5, seed: int = 0) -> None:
    """肌色の矩形に、フレームごとの無相関の雑音だけを載せた動画（脈は無い）。"""
    rng = np.random.default_rng(seed)
    x0, y0, x1, y1 = face_region(scenario)
    with av.open(str(path), "w") as container:
        stream = container.add_stream("libx264", rate=round(scenario.fps))
        stream.width, stream.height = scenario.width, scenario.height
        stream.pix_fmt = "yuv444p"
        stream.options = {"crf": "12", "preset": "ultrafast"}
        for index in range(scenario.t.shape[0]):
            image = np.full((scenario.height, scenario.width, 3), 96.0)
            image[y0:y1, x0:x1] = np.array([200.0, 150.0, 125.0]) + rng.normal(0.0, sigma, size=3)
            frame = av.VideoFrame.from_ndarray(np.clip(image, 0, 255).astype(np.uint8), "rgb24")
            frame.pts = index
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def beat_pulse(
    intervals: np.ndarray, *, fs: float = FS, sigma: float = 0.08, heights: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """拍の間隔（秒）の列から、ガウス形の拍を並べた脈波を作る。返り値は (拍の時刻, 脈波)。"""
    beats = np.concatenate([[0.5], 0.5 + np.cumsum(intervals)])
    t = np.arange(round((beats[-1] + 0.5) * fs)) / fs
    weights = np.ones(beats.size) if heights is None else heights
    pulse = np.zeros(t.size)
    for beat, height in zip(beats, weights, strict=True):
        pulse += height * np.exp(-0.5 * ((t - beat) / sigma) ** 2)
    return beats, pulse - pulse.mean()
