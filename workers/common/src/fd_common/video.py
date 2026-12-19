"""動画のフレームを読む。**画素を読む唯一の方法**（契約 §5「フレームの数え方」）。"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import av
import numpy as np


@dataclass(frozen=True)
class Frame:
    index: int
    """表示順の通し番号（0 始まり）。facetrack.npz の添字と同じ。"""
    t: float
    """先頭フレームを 0 とした時刻（秒）。"""
    rgb: np.ndarray
    """uint8 [高さ, 幅, 3]。回転の指定を適用済み。"""


def _rotation(frame: av.VideoFrame) -> int:
    """時計回りに何度回せば正しい向きになるか（0 / 90 / 180 / 270）。"""
    raw = getattr(frame, "rotation", 0) or 0
    # PyAV の rotation は反時計回りを正とする表示行列の角度。
    return round(-raw / 90.0) % 4 * 90


def _apply_rotation(rgb: np.ndarray, clockwise_degrees: int) -> np.ndarray:
    if clockwise_degrees == 0:
        return rgb
    return np.ascontiguousarray(np.rot90(rgb, k=-(clockwise_degrees // 90)))


def iter_frames(path: str | Path, start: int = 0, stop: int | None = None, step: int = 1) -> Iterator[Frame]:
    """表示順に全フレームを復号し、番号が start 以上 stop 未満で step おきのものを返す。

    番号と時刻は、範囲や間引きの指定に関わらず同じ（必ず先頭から数える）。
    """
    if step < 1 or start < 0:
        raise ValueError("start must be >= 0 and step must be >= 1")
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        time_base = float(stream.time_base) if stream.time_base else None
        first_pts: int | None = None
        fallback_fps = float(stream.average_rate) if stream.average_rate else 30.0
        for index, frame in enumerate(container.decode(stream)):
            if stop is not None and index >= stop:
                break
            if first_pts is None and frame.pts is not None:
                first_pts = frame.pts
            if index < start or (index - start) % step != 0:
                continue
            if frame.pts is not None and time_base is not None and first_pts is not None:
                t = (frame.pts - first_pts) * time_base
            else:
                t = index / fallback_fps
            rgb = _apply_rotation(frame.to_ndarray(format="rgb24"), _rotation(frame))
            yield Frame(index=index, t=float(t), rgb=rgb)


def read_meta(path: str | Path) -> dict[str, Any]:
    """動画の情報。フレーム数は全フレームを数えて求める（容器の申告値を信じない）。"""
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        has_audio = len(container.streams.audio) > 0
        codec = stream.codec_context.name
        bitrate = container.bit_rate or None
    count = 0
    last_t = 0.0
    width = height = 0
    for frame in iter_frames(path):
        count += 1
        last_t = frame.t
        if count == 1:
            height, width = frame.rgb.shape[:2]
    fps = (count - 1) / last_t if count > 1 and last_t > 0 else 0.0
    return {
        "frameCount": count,
        "durationSec": last_t + (1.0 / fps if fps > 0 else 0.0),
        "fps": fps,
        "width": width,
        "height": height,
        "hasAudio": has_audio,
        "videoCodec": codec,
        "bitrateKbps": bitrate / 1000.0 if bitrate else None,
    }
