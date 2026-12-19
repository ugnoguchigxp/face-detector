"""音声の分離（ffmpeg）。出力のサンプル 0 は映像の t=0（`iter_frames` の先頭フレーム）と同時刻。"""

from __future__ import annotations

import os
import subprocess
import wave
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np

SAMPLE_RATE = 16000
Runner = Callable[..., subprocess.CompletedProcess[bytes]]


@dataclass(frozen=True)
class StartTimes:
    lead_sec: float
    """映像の先頭フレームが、容器の最も早い時刻より何秒遅いか（0 以上）。"""


def ffmpeg_path() -> str:
    return os.environ.get("FFMPEG_PATH", "ffmpeg")


def probe_lead(video_path: Path) -> StartTimes:
    """容器の開始時刻と映像の先頭フレームの時刻の差。ffmpeg は容器の開始時刻を 0 として時刻を揃える。"""
    with av.open(str(video_path)) as container:
        stream = container.streams.video[0]
        container_start = container.start_time / av.time_base if container.start_time is not None else None
        first_pts = next((f.pts for f in container.decode(stream) if f.pts is not None), None)
        if container_start is None or first_pts is None or stream.time_base is None:
            return StartTimes(0.0)
        return StartTimes(max(0.0, float(first_pts * stream.time_base) - container_start))


def filter_chain(lead_sec: float) -> str:
    """音声の先頭を揃えるフィルター。

    `aresample=async=1:first_pts=0` で、音声が容器の開始より遅れて始まる分は先頭に無音を足す。
    映像が容器の開始より遅れて始まる（lead_sec > 0）分は、音声の先頭を切り落とす。
    最後に `apad` で足りない分を無音で埋める（長さは `-t` で映像に合わせる）。
    """
    chain = ["aresample=async=1:first_pts=0"]
    if lead_sec > 0.0005:
        chain.append(f"atrim=start={lead_sec:.6f}")
        chain.append("asetpts=PTS-STARTPTS")
    chain.append("apad")
    return ",".join(chain)


def build_args(ffmpeg: str, source: Path, *, lead_sec: float, duration_sec: float) -> list[str]:
    return [
        ffmpeg,
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-i",
        str(source),
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(SAMPLE_RATE),
        "-c:a",
        "pcm_s16le",
        "-af",
        filter_chain(lead_sec),
        "-t",
        f"{duration_sec:.6f}",
        "-f",
        "s16le",
        "pipe:1",
    ]


def speech_frames(arrays: dict[str, np.ndarray]) -> np.ndarray:
    """単独話者を前提に、顔の見えない時間や口が静止した時間の音声を除く。"""
    t = arrays["t"]
    jaw = arrays["blendshapes"][:, arrays["blendshape_names"].tolist().index("jawOpen")]
    present = arrays["present"] & np.isfinite(jaw)
    allowed = np.zeros_like(present)
    # 口の開閉が 0.4 秒幅で 0.025 以上変化したフレームだけを残す。
    left, right = np.searchsorted(t, [t - 0.2, t + 0.2])
    for i in np.flatnonzero(present):
        window = slice(left[i], right[i])
        values = jaw[window][present[window]]
        allowed[i] = np.ptp(values) >= 0.025
    return allowed


def extract_audio(
    source: Path,
    destination: Path,
    *,
    duration_sec: float,
    lead_sec: float,
    run: Runner = subprocess.run,
    allowed_frames: tuple[np.ndarray, np.ndarray] | None = None,
) -> None:
    """16kHz・モノラル・16bit の WAV を書く。長さは映像の長さに合わせる。"""
    destination.parent.mkdir(parents=True, exist_ok=True)
    args = build_args(ffmpeg_path(), source, lead_sec=lead_sec, duration_sec=duration_sec)
    # 生の音声はメモリ内だけで受け取り、許可区間以外を無音にしてから保存する。
    completed = run(args, capture_output=True, check=False)
    if completed.returncode != 0:
        destination.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg failed ({completed.returncode}): {completed.stderr[-300:]}")
    samples = np.frombuffer(completed.stdout, dtype="<i2")
    if allowed_frames is not None:
        t, allowed = allowed_frames
        masked = np.zeros_like(samples)
        starts = np.rint(t * SAMPLE_RATE).astype(int)
        ends = np.minimum(np.append(starts[1:], len(samples)), starts + SAMPLE_RATE // 10)
        for start, end in zip(starts[allowed], ends[allowed], strict=True):
            masked[start:end] = samples[start:end]
        samples = masked
    try:
        with wave.open(str(destination), "wb") as output:
            output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
            output.writeframes(samples.tobytes())
    except (Exception, SystemExit, KeyboardInterrupt):
        # 書き込み失敗や SIGTERM で途中のファイルを残さない。
        destination.unlink(missing_ok=True)
        raise
