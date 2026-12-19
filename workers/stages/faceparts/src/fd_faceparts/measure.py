"""特徴点から各寸法を計算する。

寸法の定義は `fd_common.facemesh.measure_keypoints` が正本で、ここでは呼び出して、フレームごとの値の並びと
`spec.json` の項目名に詰め替えるだけにする。
"""

from __future__ import annotations

import numpy as np
from fd_common.facemesh import measure_keypoints

DEPTH_MEASURES = frozenset({"nose.tipProjection", "jaw.chinProjection"})
"""奥行き（z）を使う寸法。単眼の映像からの推定なので、信頼度に上限を付ける。"""

RATIO_MEASURES = frozenset(
    {"face.widthToHeight", "face.thirds.upper", "face.thirds.middle", "face.thirds.lower"}
)
FOREHEAD_TO_CHEEK = "ratio.foreheadToCheek"
JAW_TO_CHEEK = "ratio.jawToCheek"


def unit_of(name: str) -> str:
    if name.endswith("Deg"):
        return "deg"
    if name in RATIO_MEASURES or name.endswith("irisVisibleRatio"):
        return "ratio"
    return "mm"


def frame_values(key: dict[str, np.ndarray], aux: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """フレームごとの寸法（名前 → [F]）。顔の形の分類に使う補助の比（`ratio.*`）も含む。"""
    count = next(iter(key.values())).shape[0]
    rows: list[dict[str, float]] = []
    for index in range(count):
        one_key = {name: value[index] for name, value in key.items()}
        one_aux = {name: value[index] for name, value in aux.items()}
        row = measure_keypoints(one_key, one_aux)
        forehead = abs(one_aux["forehead_side_l"][0] - one_aux["forehead_side_r"][0])
        row[FOREHEAD_TO_CHEEK] = float(forehead / row["face.width"])
        row[JAW_TO_CHEEK] = row["face.jawWidth"] / row["face.width"]
        rows.append(row)
    return {name: np.array([row[name] for row in rows]) for name in rows[0]}
