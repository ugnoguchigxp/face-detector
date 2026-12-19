"""段階 `ethnicity` の入口。`python -m fd_ethnicity --job-dir <jobDir>`。

同意項目 `appearance` と `ethnicity` の確認は `run_stage` が行う（無ければ main は呼ばれない）。
出力は確率と区分名だけ。切り出した顔の画像は保存せず、結果をログにも出さない。
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Protocol

import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.heavy import heavy_lock

from fd_ethnicity.aggregate import CAVEAT, aggregate
from fd_ethnicity.frames import MIN_FRAMES, read_faces, select_frames
from fd_ethnicity.model_classifier import load_classifier
from fd_ethnicity.weights import (
    MODEL_LICENSE,
    MODEL_NAME,
    MODEL_SOURCE,
    REVISION,
    ModelUnavailableError,
    ensure_weights,
)

METHOD = "fairface-race7+frame-mean"


class Classifier(Protocol):
    def predict(self, batch: np.ndarray) -> np.ndarray: ...


def make_main(
    load: Callable[[Path], Classifier] = load_classifier,
    ensure: Callable[[Path], Path] = ensure_weights,
) -> Callable[[StageContext], None]:
    """段階の本体を作る。モデルと重みの入手は引数で差し替えられる（試験用）。"""

    def main(ctx: StageContext) -> None:
        prep = ctx.prepare()
        ctx.progress(0.1, "使うフレームを選択中")
        selected = select_frames(prep)
        if len(selected) < MIN_FRAMES:
            raise StageSkip(
                "low_quality", "正面に近い品質の良い顔のフレームが足りないため、推定しませんでした。"
            )
        try:
            weights = ensure(ctx.models_dir)
        except ModelUnavailableError as error:
            raise StageSkip(
                "model_unavailable", "推定に使うモデルを入手できないため、推定しませんでした。"
            ) from error
        ctx.progress(0.3, "顔を切り出し中")
        used, batch = read_faces(ctx.manifest.video_path, prep, selected)
        if len(used) < MIN_FRAMES:
            raise StageSkip(
                "low_quality", "動画から顔のフレームを十分に読み出せなかったため、推定しませんでした。"
            )
        ctx.progress(0.5, "推定中")
        with heavy_lock():
            probabilities = load(weights).predict(batch)
        estimate = aggregate(probabilities)
        ctx.model(MODEL_NAME, REVISION, license=MODEL_LICENSE, source=MODEL_SOURCE)
        present = int(prep.present.sum())
        usable = int(prep.usable_mask().sum())
        ctx.metric(
            "ethnicity.estimate",
            estimate.value,
            unit="category",
            confidence=estimate.confidence,
            window=(float(prep.t[used].min()), float(prep.t[used].max())),
            method=METHOD,
            usable_ratio=usable / present if present else None,
            notes=estimate.notes,
            detail={
                "probabilities": estimate.probabilities,
                "caveat": CAVEAT,
                "framesUsed": len(used),
            },
        )

    return main


main = make_main()

if __name__ == "__main__":
    run_stage("ethnicity", main)
