"""モデルの読み込みと推論だけ（判断・前処理・後処理は置かない）。

FairFace の人種 7 区分だけを出すモデル。年齢・性別は出力しない。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

ARCH = "convnext_nano.in12k_ft_in1k"
FEATURE_DIM = 640
CLASS_COUNT = 7


class Classifier:
    def __init__(self, model: object) -> None:
        self._model = model

    def predict(self, batch: np.ndarray) -> np.ndarray:
        """正規化済みの入力 [N, 3, 224, 224] → 区分ごとの確率 [N, 7]（合計 1）。"""
        import torch

        with torch.inference_mode():
            logits = self._model(torch.from_numpy(batch))  # type: ignore[operator]
            return torch.softmax(logits, dim=1).numpy().astype(np.float64)


def load_classifier(weights_path: Path) -> Classifier:
    import timm
    import torch
    from torch import nn

    class RaceModel(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.backbone = timm.create_model(ARCH, pretrained=False, num_classes=0)
            self.race_head = nn.Linear(FEATURE_DIM, CLASS_COUNT)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return self.race_head(self.backbone(x))

    # weights_only=True: 重みの配列だけを読み、ファイルに仕込まれたコードは実行しない。
    checkpoint = torch.load(weights_path, map_location="cpu", weights_only=True)
    model = RaceModel()
    model.load_state_dict(checkpoint["ema"] if checkpoint.get("selected_ema") else checkpoint["model"])
    return Classifier(model.eval())
