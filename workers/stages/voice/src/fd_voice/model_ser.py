"""emotion2vec_plus_base の呼び出しだけ。区間の分割や集計は emotion.py。"""

from __future__ import annotations

import contextlib
import os
import sys
from collections.abc import Sequence
from pathlib import Path

import numpy as np

REPO = "emotion2vec/emotion2vec_plus_base"


def load_classifier(models_dir: Path):
    """モデルを読み込み、16kHz モノラルの音声 1 区間 → (ラベル, 確率) を返す関数を返す。"""
    # Hugging Face の保存先は、ライブラリを読み込む前に決める。
    os.environ["HF_HOME"] = str(models_dir / "hf")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    # 標準出力は進捗の JSON 専用なので、ライブラリの出力は標準エラーへ回す。
    with contextlib.redirect_stdout(sys.stderr):
        from funasr import AutoModel

        model = AutoModel(model=REPO, hub="hf", device="cpu", disable_update=True, disable_pbar=True)

    def classify(samples: np.ndarray) -> tuple[Sequence[str], Sequence[float]]:
        with contextlib.redirect_stdout(sys.stderr):
            output = model.generate(
                samples.astype(np.float32),
                granularity="utterance",
                extract_embedding=False,
                disable_pbar=True,
            )
        return output[0]["labels"], output[0]["scores"]

    return classify
