"""フレームごとの確率 → 全体の確率と信頼度。判断はすべてここ（モデル側には置かない）。"""

from __future__ import annotations

import re
from dataclasses import dataclass

import numpy as np

# 使うモデル（FairFace の人種 7 区分）の出力の並び。モデルの学習時の定義のまま。
CLASS_NAMES = (
    "White",
    "Black",
    "Latino_Hispanic",
    "East Asian",
    "Southeast Asian",
    "Indian",
    "Middle Eastern",
)

MIN_TOP_PROBABILITY = 0.5
"""最大の確率がこれ未満なら、区分は示さない（値は null）。"""

CAVEAT = "見た目だけからの統計的な推定です。本人の出自や自認を示すものではなく、精度には偏りがあります。"
NOTE_COARSE = "区分の定義が粗い（FairFace の 7 区分）ため、実際の背景とは一致しないことがあります。"
NOTE_CONDITIONS = "照明や画質の影響を受けます。"
NOTE_INCONCLUSIVE = "はっきりした推定は得られませんでした"


def class_id(name: str) -> str:
    """モデルの区分名 → 識別子（小文字・下線区切り）。"""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


CLASS_IDS = tuple(class_id(name) for name in CLASS_NAMES)


@dataclass(frozen=True)
class Estimate:
    value: str | None
    confidence: float | None
    probabilities: dict[str, float]
    notes: list[str]


def aggregate(frame_probabilities: np.ndarray) -> Estimate:
    """[フレーム数, 区分数] の確率から全体の推定を作る。

    - 確率はフレーム間の平均。
    - 信頼度 = 最大の確率 ×（1 − 区分ごとのフレーム間の標準偏差の平均 × 2）を 0〜1 に切り詰めたもの。
    - 最大の確率が 0.5 未満なら value も信頼度も null（断定しない）。
    """
    probabilities = np.asarray(frame_probabilities, dtype=np.float64)
    if probabilities.ndim != 2 or probabilities.shape[0] == 0 or probabilities.shape[1] != len(CLASS_IDS):
        raise ValueError(f"expected probabilities of shape [frames, {len(CLASS_IDS)}]")
    if not np.isfinite(probabilities).all():
        raise ValueError("probabilities must be finite")
    mean = probabilities.mean(axis=0)
    spread = float(probabilities.std(axis=0).mean())
    top = int(mean.argmax())
    rounded = {identifier: round(float(p), 3) for identifier, p in zip(CLASS_IDS, mean, strict=True)}
    notes = [NOTE_COARSE, NOTE_CONDITIONS]
    if float(mean[top]) < MIN_TOP_PROBABILITY:
        return Estimate(None, None, rounded, [NOTE_INCONCLUSIVE, *notes])
    confidence = float(np.clip(mean[top] * (1.0 - spread * 2.0), 0.0, 1.0))
    return Estimate(CLASS_IDS[top], round(confidence, 3), rounded, notes)
