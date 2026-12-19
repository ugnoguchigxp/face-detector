"""段階 `voice` の入口。`python -m fd_voice --job-dir <jobDir>`。

発話区間の声の高さ・間の割合・声の感情を、参考値として出す。
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any

import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.heavy import heavy_lock
from fd_common.synthetic import read_wav

from fd_voice import emotion, pitch
from fd_voice.intervals import (
    FRAME_SECONDS,
    HOP_SECONDS,
    MIN_TOTAL_SECONDS,
    SAMPLE_RATE,
    Interval,
    choose_intervals,
    frame_energy_db,
    total_length,
)
from fd_voice.pauses import pause_ratio

FALLBACK_NOTE = "音声認識の結果が無いため、簡易な発話検出を使用"
EMOTION_CAUTION = (
    "声の感情は、言語・録音環境・個人差の影響が大きい参考値です。"
    "感情の有無や強さを示すものではなく、そのように聞こえる傾向を表します"
)


def load_classifier(models_dir: Path) -> emotion.Classifier:
    """実物のモデルを読み込む（読み込めなければ例外。呼び出し側が声の感情だけを諦める）。"""
    from fd_voice.model_ser import load_classifier as load

    return load(models_dir)


def run_emotion(
    ctx: StageContext,
    samples: np.ndarray,
    chunks: Sequence[Interval],
    load: Callable[[Path], emotion.Classifier],
    lock: Callable[[], AbstractContextManager[Any]],
) -> tuple[list[emotion.ChunkResult], str | None]:
    """声の感情を推論する。結果と、出せなかった理由（出せたら None）。"""
    if not chunks:
        return [], "感情を推定できる長さ（1 秒以上）の発話区間がありません"
    try:
        with lock():
            classifier = load(ctx.models_dir)
            results = emotion.classify_chunks(samples, chunks, classifier)
    except Exception as error:
        print(f"voice emotion model failed: {type(error).__name__}", file=sys.stderr)
        return [], "声の感情のモデルを使えなかったため、感情は推定していません"
    if not results:
        return [], "声の感情のモデルから確率を得られませんでした"
    return results, None


def register_pitch(
    ctx: StageContext, samples: np.ndarray, intervals: Sequence[Interval], notes: list[str]
) -> None:
    track = pitch.estimate_f0(samples, intervals)
    cleaned, outliers = pitch.remove_octave_errors(track.f0)
    stats = pitch.summarize(cleaned)
    pitch_notes = list(notes)
    if outliers:
        pitch_notes.append(f"オクターブの誤りと思われる値を {outliers} フレーム除外")
    if stats is None:
        pitch_notes.append("有声のフレームが 1 秒分に満たないため、声の高さは算出していません")
    frames = track.f0.shape[0]
    voiced = int(np.isfinite(cleaned).sum())
    ctx.metric(
        "voice.pitch_mean",
        None if stats is None else stats.median_hz,
        unit="hz",
        window=(intervals[0].start, intervals[-1].end),
        method="pyin-median",
        usable_ratio=voiced / frames if frames else None,
        notes=pitch_notes,
        detail={} if stats is None else {"sdSemitones": stats.sd_semitones},
    )

    duration = samples.shape[0] / SAMPLE_RATE
    grid = pitch.series_grid(duration)
    energy = frame_energy_db(samples)
    energy_t = np.arange(energy.shape[0]) * HOP_SECONDS + FRAME_SECONDS / 2
    ctx.write_timeseries(
        "voice.pitch",
        unit="hz / db",
        t=[float(moment) for moment in grid],
        series={
            "f0Hz": pitch.resample_track(track.t, cleaned, grid),
            "energyDb": pitch.resample_track(energy_t, energy, grid),
        },
        description="声の高さ（Hz。無声は欠測）と音の大きさ（dB）",
    )


def register_pause(ctx: StageContext, intervals: Sequence[Interval], notes: list[str]) -> None:
    ratio, span = pause_ratio(intervals)
    ctx.metric(
        "voice.pause_ratio",
        ratio,
        unit="ratio",
        window=(span.start, span.end),
        method="speech-intervals",
        notes=notes,
    )


def register_emotion(
    ctx: StageContext, results: Sequence[emotion.ChunkResult], reason: str | None, notes: list[str]
) -> None:
    for result in results:
        ctx.segment(
            "voice.emotion",
            result.interval.start,
            result.interval.end,
            result.label,
            confidence=result.confidence,
            data={"distribution": result.distribution},
        )
    overall = emotion.summarize(results)
    if overall is None:
        ctx.metric(
            "voice.emotion_dominant",
            None,
            unit="category",
            method="emotion2vec",
            notes=[*notes, reason or "声の感情を集計できませんでした", EMOTION_CAUTION],
            detail={},
        )
        return
    ctx.metric(
        "voice.emotion_dominant",
        overall.dominant,
        unit="category",
        confidence=overall.probability,
        window=(overall.window.start, overall.window.end),
        method="emotion2vec",
        notes=[*notes, EMOTION_CAUTION],
        detail={"distribution": overall.distribution},
    )
    ctx.model(
        "emotion2vec_plus_base",
        "emotion2vec/emotion2vec_plus_base",
        license="FunASR Model Open Source License v1.1 (Hugging Face: model-license)",
        source="https://huggingface.co/emotion2vec/emotion2vec_plus_base",
    )


def analyse(
    ctx: StageContext,
    load: Callable[[Path], emotion.Classifier],
    lock: Callable[[], AbstractContextManager[Any]] = heavy_lock,
) -> None:
    samples = read_wav(ctx.require_audio())
    duration = samples.shape[0] / SAMPLE_RATE
    intervals, from_speech = choose_intervals(samples, ctx.dep_result("speech"), duration)
    spoken = total_length(intervals)
    if spoken < MIN_TOTAL_SECONDS:
        raise StageSkip("no_speech", f"発話が短すぎます（検出できた発話は合計 {spoken:.1f} 秒）")
    notes = [] if from_speech else [FALLBACK_NOTE]

    ctx.progress(0.1, "声の高さを解析中")
    register_pitch(ctx, samples, intervals, notes)
    register_pause(ctx, intervals, notes)

    ctx.progress(0.6, "声の感情を解析中")
    results, reason = run_emotion(ctx, samples, emotion.plan_chunks(intervals), load, lock)
    register_emotion(ctx, results, reason, notes)
    ctx.progress(1.0, "完了")


def main(ctx: StageContext) -> None:
    analyse(ctx, load_classifier)


if __name__ == "__main__":
    run_stage("voice", main)
