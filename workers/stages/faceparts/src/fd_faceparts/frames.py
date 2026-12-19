"""計測に使うフレームの選択（無表情で、正面または横向きのもの）。"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from fd_common.prepare import PrepareData

MAX_FRONTAL = 30
MAX_SIDE = 10
MIN_FRONTAL = 10
FRONTAL_LIMIT_DEG = 8.0
SIDE_RANGE_DEG = (20.0, 45.0)

# 無表情の条件（表情係数の名前 → 上限）。左右のあるものは両方を調べる。
NEUTRAL_LIMITS: dict[str, float] = {
    "jawOpen": 0.1,
    "mouthSmileLeft": 0.2,
    "mouthSmileRight": 0.2,
    "eyeBlinkLeft": 0.2,
    "eyeBlinkRight": 0.2,
    "browDownLeft": 0.3,
    "browDownRight": 0.3,
    "browInnerUp": 0.3,
}


@dataclass(frozen=True)
class FrameSelection:
    """選んだフレームの番号（`facetrack.npz` の添字）。"""

    frontal: np.ndarray
    side_left: np.ndarray
    """画面の左を向いたフレーム（yaw が負）。"""
    side_right: np.ndarray
    """画面の右を向いたフレーム（yaw が正）。"""
    present_count: int
    """対象者が検出されたフレームの数（選別の前）。"""

    @property
    def side(self) -> np.ndarray:
        return np.sort(np.concatenate([self.side_left, self.side_right]))

    @property
    def all(self) -> np.ndarray:
        return np.sort(np.concatenate([self.frontal, self.side]))


def neutral_mask(prep: PrepareData) -> np.ndarray:
    """表情が無いフレーム。係数が欠けている（NaN）フレームは含めない。"""
    mask = np.ones(prep.frame_count, dtype=bool)
    for name, limit in NEUTRAL_LIMITS.items():
        mask &= prep.bs(name) < limit
    return mask


def expression_score(prep: PrepareData) -> np.ndarray:
    """表情の強さの目安（小さいほど無表情）。無表情の条件に使った係数の合計。"""
    return sum((prep.bs(name) for name in NEUTRAL_LIMITS), start=np.zeros(prep.frame_count))


def spread(candidates: np.ndarray, limit: int) -> np.ndarray:
    """候補（時刻順）から、時刻が散らばるように最大 limit 枚を選ぶ。"""
    if candidates.shape[0] <= limit:
        return candidates
    positions = np.linspace(0, candidates.shape[0] - 1, limit).round().astype(int)
    return candidates[positions]


def select_frames(prep: PrepareData) -> FrameSelection:
    base = prep.usable_mask() & np.isfinite(prep.landmarks).all(axis=(1, 2)) & neutral_mask(prep)
    yaw, pitch, roll = prep.head_euler[:, 0], prep.head_euler[:, 1], prep.head_euler[:, 2]
    frontal = base & (np.abs(yaw) < FRONTAL_LIMIT_DEG) & (np.abs(pitch) < FRONTAL_LIMIT_DEG)
    frontal &= np.abs(roll) < FRONTAL_LIMIT_DEG
    turned = base & (np.abs(yaw) >= SIDE_RANGE_DEG[0]) & (np.abs(yaw) <= SIDE_RANGE_DEG[1])
    return FrameSelection(
        frontal=spread(np.flatnonzero(frontal), MAX_FRONTAL),
        side_left=spread(np.flatnonzero(turned & (yaw < 0)), MAX_SIDE),
        side_right=spread(np.flatnonzero(turned & (yaw > 0)), MAX_SIDE),
        present_count=int(prep.present.sum()),
    )
