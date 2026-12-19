"""追跡結果を重ねた確認用の画像（`debug/track_overlay.jpg`）。"""

from __future__ import annotations

import cv2
import numpy as np

from fd_prepare.keyframes import blur_regions

TILES = 6
COLUMNS = 3
TILE_WIDTH = 480
SUBJECT_COLOR = (0, 220, 0)
OTHER_COLOR = (230, 40, 40)
POINT_COLOR = (255, 220, 0)


def overlay_indices(frame_count: int, tiles: int = TILES) -> list[int]:
    """等間隔のフレーム番号（重複なし）。"""
    return sorted({round(i) for i in np.linspace(0, frame_count - 1, tiles)}) if frame_count else []


def render_tile(
    rgb: np.ndarray,
    t: float,
    subject_box: np.ndarray | None,
    subject_landmarks: np.ndarray | None,
    other_boxes: list[np.ndarray],
) -> np.ndarray:
    """1フレームに、対象者の枠と点、他の顔の枠（顔はぼかす）を描く。"""
    height, width = rgb.shape[:2]
    scale = TILE_WIDTH / width
    tile = cv2.resize(rgb, (TILE_WIDTH, max(1, round(height * scale))), interpolation=cv2.INTER_AREA)
    h, w = tile.shape[:2]
    blur_regions(tile, other_boxes, (0, 0), (w, h))
    for box in other_boxes:
        cv2.rectangle(
            tile, (int(box[0] * w), int(box[1] * h)), (int(box[2] * w), int(box[3] * h)), OTHER_COLOR, 2
        )
    if subject_box is not None:
        cv2.rectangle(
            tile,
            (int(subject_box[0] * w), int(subject_box[1] * h)),
            (int(subject_box[2] * w), int(subject_box[3] * h)),
            SUBJECT_COLOR,
            2,
        )
    if subject_landmarks is not None:
        for x, y in subject_landmarks[:, :2]:
            cv2.circle(tile, (round(float(x) * w), round(float(y) * h)), 1, POINT_COLOR, -1)
    cv2.putText(tile, f"t={t:.2f}s", (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return tile


def compose_grid(tiles: list[np.ndarray]) -> np.ndarray:
    """タイルを COLUMNS 列に並べる。足りない所は黒。"""
    rows = []
    for start in range(0, len(tiles), COLUMNS):
        row = tiles[start : start + COLUMNS]
        row += [np.zeros_like(tiles[0])] * (COLUMNS - len(row))
        rows.append(np.concatenate(row, axis=1))
    return np.concatenate(rows, axis=0)
