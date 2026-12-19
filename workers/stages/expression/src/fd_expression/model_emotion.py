"""HSEmotion（enet_b0_8_va_mtl）の読み込みと、顔画像の推論だけ。判断や計算は書かない。"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from fd_expression.weights import MODEL_NAME, ensure_weights


class EmotionModel:
    def __init__(self, weights: Path) -> None:
        from hsemotion_onnx import facial_emotions

        original = facial_emotions.get_model_path
        # ライブラリ既定の保存先（ホーム直下）ではなく、data/models の重みを読ませる。
        facial_emotions.get_model_path = lambda _name: str(weights)
        try:
            self._recognizer = facial_emotions.HSEmotionRecognizer(MODEL_NAME)
        finally:
            facial_emotions.get_model_path = original
        classes = self._recognizer.idx_to_class
        self.labels: list[str] = [classes[index] for index in range(len(classes))]
        self.input_size: int = self._recognizer.img_size

    def predict(self, crops: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]:
        """RGB の顔画像（input_size 四方）→ (確率 [B, 8]、valence・arousal [B, 2])。"""
        _, scores = self._recognizer.predict_multi_emotions(crops, logits=False)
        count = len(self.labels)
        return np.asarray(scores[:, :count]), np.asarray(scores[:, count : count + 2])


def load_emotion_model(models_dir: Path) -> EmotionModel:
    return EmotionModel(ensure_weights(models_dir))
