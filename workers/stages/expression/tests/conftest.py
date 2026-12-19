from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest

from fd_expression.labels import LABELS

MODEL_LABELS = ["Anger", "Contempt", "Disgust", "Fear", "Happiness", "Neutral", "Sadness", "Surprise"]
_INTERNAL = {
    "Neutral": "neutral",
    "Happiness": "happy",
    "Sadness": "sad",
    "Surprise": "surprise",
    "Fear": "fear",
    "Disgust": "disgust",
    "Anger": "anger",
    "Contempt": "contempt",
}

Script = Callable[[int], tuple[str, float]]


def one_hot(label: str, strength: float) -> np.ndarray:
    """label に strength、残りを均等に割った 8 分類の確率（LABELS の順）。"""
    row = np.full(len(LABELS), (1.0 - strength) / (len(LABELS) - 1))
    row[LABELS.index(label)] = strength
    return row


class ScriptedModel:
    """モデルの偽物。i 番目に推論された顔に、台本どおりの確率を返す（モデルの出力の並びで）。"""

    labels = MODEL_LABELS
    input_size = 32

    def __init__(self, script: Script) -> None:
        self.script = script
        self.calls = 0
        self.crop_shapes: set[tuple[int, ...]] = set()

    def predict(self, crops: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
        rows, va = [], []
        for crop in crops:
            self.crop_shapes.add(tuple(crop.shape))
            label, strength = self.script(self.calls)
            self.calls += 1
            probs = one_hot(label, strength)
            rows.append([probs[LABELS.index(_INTERNAL[name])] for name in MODEL_LABELS])
            va.append([0.4, -0.2] if label == "happy" else [0.0, 0.0])
        return np.array(rows), np.array(va)


@pytest.fixture
def loader() -> Callable[[Script], Callable[[Path], ScriptedModel]]:
    def make(script: Script) -> Callable[[Path], ScriptedModel]:
        model = ScriptedModel(script)
        return lambda _models_dir: model

    return make
