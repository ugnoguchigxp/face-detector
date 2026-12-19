"""silero-vad（ONNX）の呼び出しだけ。整形は vad.py。"""

from __future__ import annotations

import numpy as np
from pysilero_vad import SileroVoiceActivityDetector

CHUNK_SAMPLES = SileroVoiceActivityDetector.chunk_samples()


def speech_probabilities(samples: np.ndarray) -> list[float]:
    """16kHz モノラル（−1〜1）の音声を 512 サンプルごとに見て、発話の確率を返す。"""
    detector = SileroVoiceActivityDetector()
    count = -(-samples.shape[0] // CHUNK_SAMPLES)
    padded = np.zeros(count * CHUNK_SAMPLES, dtype=np.float32)
    padded[: samples.shape[0]] = samples
    return [
        float(detector.process_array(padded[start : start + CHUNK_SAMPLES]))
        for start in range(0, padded.shape[0], CHUNK_SAMPLES)
    ]
