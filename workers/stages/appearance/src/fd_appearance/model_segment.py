"""髪の分割モデル（MediaPipe Image Segmenter）の読み込みと推論だけ。判断や計算は hair.py に置く。"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import mediapipe as mp
import numpy as np
from fd_common.heavy import heavy_lock
from mediapipe.tasks.python import BaseOptions, vision

from fd_appearance.weights import ModelUnavailableError, ensure_model

HAIR_CLASS = 1  # 0 背景、1 髪、2 体の肌、3 顔の肌、4 服、5 その他


@contextmanager
def open_segmenter(models_dir: Path) -> Iterator[object]:
    """重い推論の排他の中で、髪の確率を返す関数を渡す。"""
    path = ensure_model(models_dir)
    with heavy_lock():
        try:
            options = vision.ImageSegmenterOptions(
                base_options=BaseOptions(model_asset_path=str(path)),
                running_mode=vision.RunningMode.IMAGE,
                output_confidence_masks=True,
                output_category_mask=False,
            )
            segmenter = vision.ImageSegmenter.create_from_options(options)
        except (RuntimeError, ValueError) as error:
            raise ModelUnavailableError(f"cannot load segmenter: {error}") from error

        def hair_probability(rgb256: np.ndarray) -> np.ndarray:
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb256))
            result = segmenter.segment(image)
            mask = result.confidence_masks[HAIR_CLASS].numpy_view()
            return np.array(mask, dtype=np.float32).reshape(rgb256.shape[:2])

        try:
            yield hair_probability
        finally:
            segmenter.close()
