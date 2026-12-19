"""試験用の合成音と偽のモデル。"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

SAMPLE_RATE = 16000

RAW_LABELS = [
    "生气/angry",
    "厌恶/disgusted",
    "恐惧/fearful",
    "开心/happy",
    "中立/neutral",
    "其他/other",
    "难过/sad",
    "吃惊/surprised",
    "<unk>",
]


def harmonic(freq: float, seconds: float, amplitude: float = 0.3) -> np.ndarray:
    """調波音（基本波と 4 倍音まで）。"""
    t = np.arange(round(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    wave = sum(np.sin(2 * np.pi * freq * k * t) / k for k in range(1, 5))
    return (amplitude * wave / 2.0).astype(np.float32)


def silence(seconds: float) -> np.ndarray:
    return np.zeros(round(seconds * SAMPLE_RATE), dtype=np.float32)


def two_tones() -> np.ndarray:
    """220Hz 2 秒 → 無音 1 秒 → 330Hz 2 秒。"""
    return np.concatenate([harmonic(220.0, 2.0), silence(1.0), harmonic(330.0, 2.0)])


def speech_result(*spans: tuple[float, float]) -> dict:
    """音声認識の結果（必要な部分だけ）。"""
    return {
        "status": "ok",
        "segments": [
            {"kind": "speech.utterance", "t0": a, "t1": b, "label": "x", "confidence": 0.9, "data": {}}
            for a, b in spans
        ],
    }


class FakeClassifier:
    """偽のモデル。区間ごとに決めた確率を返し、呼ばれた音声の長さを記録する。"""

    def __init__(self, scores: Sequence[Sequence[float]], labels: Sequence[str] = RAW_LABELS) -> None:
        self.scores = list(scores)
        self.labels = list(labels)
        self.lengths: list[float] = []

    def __call__(self, samples: np.ndarray) -> tuple[list[str], list[float]]:
        self.lengths.append(samples.shape[0] / SAMPLE_RATE)
        return self.labels, list(self.scores[(len(self.lengths) - 1) % len(self.scores)])


def one_hot(index: int, size: int = 9) -> list[float]:
    return [1.0 if i == index else 0.0 for i in range(size)]
