"""全フレームを順に推論する。画像は保持しない。"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterable

import numpy as np
from fd_common.video import Frame

from fd_prepare.subject import AMBIGUOUS_RATIO
from fd_prepare.types import FaceDetector, FrameScan, PoseDetector, Scan

PROGRESS_INTERVAL_SEC = 1.0


def clipped_box(landmarks: np.ndarray) -> np.ndarray:
    """顔の点の外接矩形（0〜1 に収める）。"""
    xy = landmarks[:, :2]
    return np.clip(np.concatenate([xy.min(axis=0), xy.max(axis=0)]), 0.0, 1.0).astype(np.float32)


def face_brightness(rgb: np.ndarray, box: np.ndarray) -> float:
    """顔の枠の中の平均輝度（0〜255）。"""
    height, width = rgb.shape[:2]
    x0, x1 = int(box[0] * width), max(int(np.ceil(box[2] * width)), int(box[0] * width) + 1)
    y0, y1 = int(box[1] * height), max(int(np.ceil(box[3] * height)), int(box[1] * height) + 1)
    region = rgb[y0:y1:2, x0:x1:2].astype(np.float32)
    if region.size == 0:
        return float("nan")
    return float((region @ np.array([0.299, 0.587, 0.114], dtype=np.float32)).mean())


def next_timestamp_ms(t: float, previous: int) -> int:
    """VIDEO モードに渡す、単調に増える整数のミリ秒。丸めた結果が前以下なら +1 する。"""
    return max(round(t * 1000), previous + 1)


def scan_video(
    frames: Iterable[Frame],
    face: FaceDetector,
    pose: PoseDetector,
    *,
    total_frames: int,
    check_ambiguous: bool,
    progress: Callable[[float], None] = lambda _fraction: None,
    clock: Callable[[], float] = time.monotonic,
) -> Scan:
    """顔と肩を推論する。check_ambiguous のとき、同時に2つ以上の顔が映るフレームが基準を超えたら打ち切る。"""
    scan = Scan(frames=[], t=np.zeros(0))
    times: list[float] = []
    face_ts = pose_ts = -1
    multi = 0
    last_report = clock()
    for frame in frames:
        face_ts = next_timestamp_ms(frame.t, face_ts)
        pose_ts = next_timestamp_ms(frame.t, pose_ts)
        faces = face.detect(frame.rgb, face_ts)
        boxes = np.array([clipped_box(f.landmarks) for f in faces], dtype=np.float32).reshape(-1, 4)
        scan.frames.append(
            FrameScan(
                faces=faces,
                boxes=boxes,
                brightness=np.array([face_brightness(frame.rgb, b) for b in boxes], dtype=np.float32),
                poses=pose.detect(frame.rgb, pose_ts),
            )
        )
        times.append(frame.t)
        scan.face_count_max = max(scan.face_count_max, len(faces))
        multi += len(faces) >= 2
        if check_ambiguous and multi > AMBIGUOUS_RATIO * total_frames:
            scan.aborted = True
            break
        if clock() - last_report >= PROGRESS_INTERVAL_SEC:
            last_report = clock()
            progress(len(times) / max(total_frames, 1))
    scan.t = np.array(times, dtype=np.float64)
    return scan
