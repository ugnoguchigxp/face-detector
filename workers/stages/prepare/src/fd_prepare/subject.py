"""複数の顔から対象者を選び、追い続ける（純粋な計算）。"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
from fd_common import StageSkip

IOU_THRESHOLD = 0.3
AMBIGUOUS_RATIO = 0.05
HINT_WINDOW_SEC = 1.0
AMBIGUOUS_MESSAGE = "対象者を画面上で指定してください"


def box_iou(a: np.ndarray, b: np.ndarray) -> float:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0.0
    inter = float(width * height)
    union = float((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1])) - inter
    return inter / union if union > 0 else 0.0


def _follow(
    boxes: Sequence[np.ndarray], t: np.ndarray, frames: range, seed_box: np.ndarray, assignment: np.ndarray
) -> None:
    """短い欠測だけを補う。長い中断や交差後の顔を位置だけで再指定しない。"""
    last = seed_box
    previous = frames.start - frames.step
    for frame in frames:
        # 可変フレームレートでも、無検出の時間と映像自体の飛びを区別して検査する。
        if abs(t[frame] - t[previous + frames.step]) > 1.0 or abs(t[frame] - t[frame - frames.step]) > 1.0:
            break
        matches = [i for i, box in enumerate(boxes[frame]) if box_iou(last, box) >= IOU_THRESHOLD]
        if len(matches) > 1:
            break
        if matches:
            index = matches[0]
            last = boxes[frame][index]
            if any(i != index and box_iou(last, b) > 0 for i, b in enumerate(boxes[frame])):
                break
            assignment[frame] = index
            previous = frame


def _longest_tracklet_end(boxes: Sequence[np.ndarray]) -> tuple[int, int]:
    """直前のフレームとの重なりでつないだ、最も長い連なりの終わりの (フレーム, 顔の番号)。"""
    best = (0, 0, -1)  # (長さ, フレーム, 顔)
    previous: list[tuple[np.ndarray, int]] = []
    for frame, current in enumerate(boxes):
        lengths: list[tuple[np.ndarray, int]] = []
        for index, box in enumerate(current):
            run = 1 + max(
                (length for prev_box, length in previous if box_iou(prev_box, box) >= IOU_THRESHOLD),
                default=0,
            )
            lengths.append((box, run))
            if run > best[0]:
                best = (run, frame, index)
        previous = lengths
    return best[1], best[2]


def _find_hint(boxes: Sequence[np.ndarray], t: np.ndarray, hint: dict[str, float]) -> tuple[int, int] | None:
    """時刻 t に最も近いフレームで、点 (x, y) を含む顔。無ければ前後 1 秒の範囲で近い順に探す。"""
    distance = np.abs(t - hint["t"])
    within = [int(i) for i in np.argsort(distance, kind="stable") if distance[i] <= HINT_WINDOW_SEC]
    point = np.array([hint["x"], hint["y"]])
    for frame in within:
        inside = [
            (float(np.hypot(*((box[:2] + box[2:]) / 2 - point))), index)
            for index, box in enumerate(boxes[frame])
            if box[0] <= point[0] <= box[2] and box[1] <= point[1] <= box[3]
        ]
        if inside:
            return frame, min(inside)[1]
    return None


def select_subject(boxes: Sequence[np.ndarray], t: np.ndarray, hint: dict[str, float] | None) -> np.ndarray:
    """フレームごとの対象者の顔の番号（int [N]。映っていなければ -1）を返す。

    顔が1つも無い、または対象者を決められないときは StageSkip。
    """
    count = len(boxes)
    if not any(len(frame) for frame in boxes):
        raise StageSkip("no_face", "動画の中に顔が検出されませんでした。")
    if hint is None:
        if sum(len(frame) >= 2 for frame in boxes) > AMBIGUOUS_RATIO * count:
            raise StageSkip("subject_ambiguous", AMBIGUOUS_MESSAGE)
        seed = _longest_tracklet_end(boxes)
    else:
        found = _find_hint(boxes, t, hint)
        if found is None:
            raise StageSkip("subject_ambiguous", AMBIGUOUS_MESSAGE)
        seed = found
    seed_box = boxes[seed[0]][seed[1]]
    if any(i != seed[1] and box_iou(seed_box, b) > 0 for i, b in enumerate(boxes[seed[0]])):
        raise StageSkip("subject_ambiguous", "顔が重なっています。顔が離れた時刻で対象者を指定してください。")
    assignment = np.full(count, -1, dtype=np.int64)
    assignment[seed[0]] = seed[1]
    _follow(boxes, t, range(seed[0] + 1, count), seed_box, assignment)
    _follow(boxes, t, range(seed[0] - 1, -1, -1), seed_box, assignment)
    return assignment
