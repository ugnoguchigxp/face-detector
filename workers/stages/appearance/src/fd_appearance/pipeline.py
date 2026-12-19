"""段階の本体。フレームの選択 → 白の補正 → 測定 → 指標と成果物。"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack
from dataclasses import dataclass
from pathlib import Path

from fd_common import StageContext, StageSkip
from fd_common.prepare import subject_image
from fd_common.video import Frame

from fd_appearance import white_balance
from fd_appearance.frames import MIN_FRAMES, select_frames
from fd_appearance.hair import HairSegmenter, hair_mask
from fd_appearance.measure import FrameMeasure, measure_frame
from fd_appearance.regions import build_regions, sclera_mask
from fd_appearance.report import Overlay, write_images, write_metrics
from fd_appearance.weights import SEGMENTER_URL, ModelUnavailableError

LOW_QUALITY_MESSAGE = (
    "顔が正面に近く、目が開いていて、品質の良い場面が足りないため、外見を測れませんでした（3 枚未満）。"
)


@dataclass
class Deps:
    """外部との接点（試験では差し替える）。"""

    frames: Callable[..., Iterator[Frame]]
    """`fd_common.video.iter_frames` と同じ呼び方。"""
    open_segmenter: Callable[[Path], AbstractContextManager[HairSegmenter]]
    """重みの置き場を受け取り、髪の確率を返す関数を渡す文脈管理。入手できなければ ModelUnavailableError。"""


def _analyze_frames(
    ctx: StageContext, deps: Deps, segmenter: HairSegmenter | None, indices: list[int]
) -> tuple[list[tuple[float, FrameMeasure]], Overlay | None, int]:
    prep = ctx.prepare()
    wanted = set(indices)
    keep = indices[len(indices) // 2]
    measures: list[tuple[float, FrameMeasure]] = []
    overlay: Overlay | None = None
    unbalanced = 0
    for frame in deps.frames(ctx.manifest.video_path, stop=indices[-1] + 1):
        if frame.index not in wanted:
            continue
        height, width = frame.rgb.shape[:2]
        regions = build_regions(prep.landmarks[frame.index], width, height)
        white = white_balance.estimate_white(frame.rgb, sclera_mask(regions))
        balanced = frame.rgb if white is None else white_balance.correct(frame.rgb, white)
        unbalanced += white is None
        hair = None if segmenter is None else hair_mask(frame.rgb, prep.box[frame.index], segmenter)
        measures.append((frame.t, measure_frame(balanced, regions, hair)))
        if frame.index == keep:
            overlay = Overlay(subject_image(frame.rgb, prep.box[frame.index]), regions, hair)
        ctx.progress(0.1 + 0.7 * len(measures) / len(indices), "色を測定中")
    return measures, overlay, unbalanced


def run(ctx: StageContext, deps: Deps) -> None:
    indices = select_frames(ctx.prepare())
    if len(indices) < MIN_FRAMES:
        raise StageSkip("low_quality", LOW_QUALITY_MESSAGE)
    ctx.progress(0.05, "髪の分割モデルを準備中")
    with ExitStack() as stack:
        try:
            segmenter: HairSegmenter | None = stack.enter_context(deps.open_segmenter(ctx.models_dir))
            ctx.model(
                "MediaPipe Selfie Multiclass Segmenter 256x256",
                "float32/latest",
                license="Apache-2.0",
                source=SEGMENTER_URL,
            )
        except ModelUnavailableError:
            segmenter = None
        measures, overlay, unbalanced = _analyze_frames(ctx, deps, segmenter, indices)
    if len(measures) < MIN_FRAMES or overlay is None:
        raise StageSkip("low_quality", LOW_QUALITY_MESSAGE)
    colors = write_metrics(ctx, measures, unbalanced, hair_unavailable=segmenter is None)
    ctx.progress(0.9, "確認用の画像を書き出し中")
    write_images(ctx, overlay, colors)
    ctx.progress(1.0, "完了")
