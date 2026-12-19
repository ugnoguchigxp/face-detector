"""分類名。モデルの出力の並びはライブラリの定義から取り、ここの綴りに対応させる。"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

LABELS: tuple[str, ...] = ("neutral", "happy", "sad", "surprise", "fear", "disgust", "anger", "contempt")

_FROM_MODEL = {
    "Neutral": "neutral",
    "Happiness": "happy",
    "Sadness": "sad",
    "Surprise": "surprise",
    "Fear": "fear",
    "Disgust": "disgust",
    "Anger": "anger",
    "Contempt": "contempt",
}


def reorder(probabilities: np.ndarray, model_labels: Sequence[str]) -> np.ndarray:
    """モデルの出力の列 [.., 8] を LABELS の順に並べ替える。未知の分類名は例外。"""
    try:
        names = [_FROM_MODEL[name] for name in model_labels]
    except KeyError as error:
        raise ValueError(f"unknown emotion label from the model: {error.args[0]}") from None
    if sorted(names) != sorted(LABELS):
        raise ValueError("the model labels do not cover the 8 expression classes")
    return probabilities[..., [names.index(label) for label in LABELS]]
