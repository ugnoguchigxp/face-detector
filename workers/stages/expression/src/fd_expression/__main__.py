"""段階 `expression` の入口。`python -m fd_expression --job-dir <jobDir>`。"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Protocol

import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.heavy import heavy_lock
from fd_common.video import iter_frames

from fd_expression.au import compute_aus, downsample
from fd_expression.crop import crop_face
from fd_expression.episodes import (
    SPEAKING_CONFIDENCE_FACTOR,
    au_means,
    find_episodes,
    is_speaking,
    top_aus,
)
from fd_expression.labels import LABELS, reorder
from fd_expression.model_emotion import load_emotion_model
from fd_expression.selection import ANALYSIS_FPS, STEP, select_frames, smooth
from fd_expression.summary import CAVEAT, MIN_ANALYZED_FRAMES, summarize
from fd_expression.weights import (
    MODEL_NAME,
    WEIGHTS_URL,
    ModelUnavailableError,
    library_version,
)

BATCH_SIZE = 32


class EmotionPredictor(Protocol):
    labels: list[str]
    input_size: int

    def predict(self, crops: list[np.ndarray]) -> tuple[np.ndarray, np.ndarray]: ...


ModelLoader = Callable[[Path], EmotionPredictor]


def _infer(
    ctx: StageContext,
    frames: np.ndarray,
    bins: np.ndarray,
    grid: int,
    loader: ModelLoader,
) -> tuple[np.ndarray, np.ndarray]:
    """選んだフレームを 32 枚ずつ推論する。格子上の確率 [K, 8] と valence・arousal [K, 2] を返す。"""
    prep = ctx.prepare()
    probs = np.full((grid, len(LABELS)), np.nan)
    valence_arousal = np.full((grid, 2), np.nan)
    row_of = {int(frame): int(bin_) for frame, bin_ in zip(frames, bins, strict=True)}
    with heavy_lock():
        try:
            model = loader(ctx.models_dir)
        except ModelUnavailableError as error:
            raise StageSkip("model_unavailable", f"表情の分類モデルを利用できません。{error}") from error
        ctx.model(
            MODEL_NAME,
            library_version(),
            license="library: Apache-2.0; weights: unverified",
            source=WEIGHTS_URL,
        )
        pending: list[tuple[int, np.ndarray]] = []

        def flush() -> None:
            raw_probs, raw_va = model.predict([crop for _, crop in pending])
            ordered = reorder(np.asarray(raw_probs, dtype=np.float64), model.labels)
            rows = [row for row, _ in pending]
            probs[rows] = ordered
            valence_arousal[rows] = np.clip(np.asarray(raw_va, dtype=np.float64), -1.0, 1.0)
            pending.clear()

        done = 0
        for frame in iter_frames(ctx.manifest.video_path, stop=int(frames.max()) + 1):
            row = row_of.get(frame.index)
            if row is None:
                continue
            crop = crop_face(frame.rgb, prep.landmarks[frame.index], prep.box[frame.index], model.input_size)
            pending.append((row, crop))
            done += 1
            if len(pending) >= BATCH_SIZE:
                flush()
                ctx.progress(0.1 + 0.8 * done / len(frames), "表情を分類中")
        if pending:
            flush()
    return probs, valence_arousal


def main(ctx: StageContext, loader: ModelLoader = load_emotion_model) -> None:
    prep = ctx.prepare()
    if not prep.present.any():
        raise StageSkip("no_face", "対象者の顔が検出されなかったため、表情を分析できません。")
    bins, frames = select_frames(prep)
    if len(frames) < MIN_ANALYZED_FRAMES:
        raise StageSkip(
            "low_quality", "表情を分析できる正面向きのフレームが 5 秒分に満たないため、分析しませんでした。"
        )
    ctx.progress(0.05, "表情係数から Action Unit を計算中")
    aus = compute_aus(prep.blendshape_names, prep.blendshapes)
    grid = int(np.floor(prep.t[-1] * ANALYSIS_FPS + 1e-6)) + 1
    raw_probs, raw_va = _infer(ctx, frames, bins, grid, loader)

    probs = smooth(raw_probs)
    valence, arousal = smooth(raw_va[:, 0]), smooth(raw_va[:, 1])
    if int(np.isfinite(probs).all(axis=1).sum()) < MIN_ANALYZED_FRAMES:
        raise StageSkip("low_quality", "解析できたフレームが 5 秒分に満たないため、分析しませんでした。")
    ctx.progress(0.92, "結果をまとめています")

    for episode in find_episodes(probs):
        means = au_means(prep.t, aus, episode.t0, episode.t1)
        speaking = is_speaking(prep.t, aus, episode.t0, episode.t1)
        window = slice(episode.first, episode.last + 1)
        data: dict[str, object] = {
            "valence": float(np.nanmean(valence[window])),
            "arousal": float(np.nanmean(arousal[window])),
            "topAus": top_aus(means),
        }
        confidence = episode.mean_probability
        if speaking:
            confidence *= SPEAKING_CONFIDENCE_FACTOR
            data["speaking"] = True
        ctx.segment(
            "expression.episode",
            episode.t0,
            episode.t1,
            episode.label,
            confidence=min(1.0, confidence),
            data=data,
        )

    result = summarize(probs, valence, arousal, grid)
    window = (result.t0, result.t1)
    method = "hsemotion enet_b0_8_va_mtl + 1s moving average"
    ctx.metric(
        "expression.dominant",
        result.dominant,
        unit="category",
        window=window,
        method=method,
        usable_ratio=result.analyzed_ratio,
        notes=[CAVEAT],
        detail={"distribution": result.distribution},
    )
    for key, value in (("expression.valence", result.valence), ("expression.arousal", result.arousal)):
        ctx.metric(
            key,
            value,
            unit="score",
            window=window,
            method=method,
            usable_ratio=result.analyzed_ratio,
            notes=["平滑化した値の平均です。参考値であり、内面の状態を示すものではありません。"],
        )

    au_t, au_series = downsample(prep.t, aus)
    ctx.write_timeseries(
        "expression.au",
        unit="0-1",
        t=au_t,
        series=au_series,
        description="表情係数から求めた Action Unit の強さ（10Hz）",
    )
    ctx.write_timeseries(
        "expression.valence_arousal",
        unit="-1..1",
        t=np.arange(grid) * STEP,
        series={"valence": valence, "arousal": arousal},
        description="表情から推定した快不快（valence）と覚醒度（arousal）の参考値（5Hz、1秒の移動平均）",
    )


if __name__ == "__main__":
    run_stage("expression", main)
