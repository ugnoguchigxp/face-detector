"""試験の補助。合成の点（標準の顔の形を既知の向きに回して平行投影したもの）を作る。"""

from __future__ import annotations

import numpy as np
from fd_common.synthetic import Scenario, build_facetrack


def scenario_of(
    count: int,
    *,
    yaw=0.0,
    pitch=0.0,
    roll=0.0,
    px_per_mm: float = 2.0,
    scale_x: float = 1.0,
) -> Scenario:
    def column(value) -> np.ndarray:
        return np.broadcast_to(np.asarray(value, dtype=np.float64), (count,)).copy()

    return Scenario(
        duration=count / 30.0,
        px_per_mm=px_per_mm,
        yaw=column(yaw),
        pitch=column(pitch),
        roll=column(roll),
        jaw_open=np.zeros(count),
        blink=np.zeros(count),
        present=np.ones(count, dtype=bool),
        scale_x=scale_x,
    )


def landmarks_of(scenario: Scenario) -> np.ndarray:
    return build_facetrack(scenario)["landmarks"]
