"""段階 `lipsync` の入口。`python -m fd_lipsync --job-dir <jobDir>`。

A: 口の動きと音声の対応から、話している区間と音声と映像のずれを求める（モデル不要）。
B: 英語に限り、口の動きだけから発話内容を読む（実験的）。
"""

from __future__ import annotations

import sys
from collections.abc import Callable
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any

import numpy as np
from fd_common import StageContext, StageSkip, run_stage
from fd_common.heavy import heavy_lock
from fd_common.synthetic import read_wav

from fd_lipsync import vsr
from fd_lipsync.envelope import change_magnitude, envelope_on_grid
from fd_lipsync.mouth import (
    GRID_HZ,
    activity,
    grid_times,
    raw_mouth_opening,
    to_grid,
)
from fd_lipsync.speaking import (
    SpeakingRegion,
    audio_from_envelope,
    audio_from_utterances,
    find_regions,
    shift_to_mouth_time,
    total_seconds,
)
from fd_lipsync.sync import SyncResult, estimate_offset

MIN_FACE_SECONDS = 5.0
MIN_SYNC_CONFIDENCE_TO_CORRECT = 0.3
LOW_SPEAKING_RATIO = 0.5
NO_AUDIO_NOTE = "音声が無いため求められません"

Loader = Callable[[Path], vsr.Recognizer]


def load_recognizer(models_dir: Path) -> vsr.Recognizer:
    """読唇のモデルを読み込む。使えない場合は `ModelUnavailable`。"""
    try:
        from fd_lipsync.model_vsr import AutoAvsr

        return AutoAvsr(models_dir)
    except vsr.ModelUnavailable:
        raise
    except Exception as error:
        print(f"lip-reading model could not be loaded: {type(error).__name__}: {error}", file=sys.stderr)
        raise vsr.ModelUnavailable("読唇のモデルを読み込めませんでした") from error


def face_seconds(t: np.ndarray, present: np.ndarray) -> float:
    """対象者の顔が検出されていた時間（秒）。"""
    if t.shape[0] < 2:
        return 0.0
    return float(present.sum() * np.median(np.diff(t)))


def speech_inputs(ctx: StageContext) -> tuple[str | None, list[tuple[float, float, str]]]:
    """音声認識の結果から、言語と発話の一覧。無ければ言語は manifest、発話は空。"""
    language = None if ctx.manifest.language == "auto" else ctx.manifest.language
    utterances: list[tuple[float, float, str]] = []
    result = ctx.dep_result("speech")
    if result is not None:
        for metric in result["metrics"]:
            if metric["key"] == "speech.language" and isinstance(metric["value"], str):
                language = metric["value"]
        utterances = [
            (s["t0"], s["t1"], s["label"]) for s in result["segments"] if s["kind"] == "speech.utterance"
        ]
    return language, utterances


def register_sync(ctx: StageContext, sync: SyncResult | None, duration: float, mouth_valid: float) -> None:
    """ずれと信頼度の指標。sync が None のときは音声が無い。"""
    notes = [NO_AUDIO_NOTE] if sync is None else ([sync.note] if sync.note else [])
    window = None if sync is None else (0.0, duration)
    offset = None if sync is None else sync.offset_ms
    confidence = None if sync is None else sync.confidence
    ctx.metric(
        "lipsync.av_offset",
        offset,
        unit="ms",
        confidence=confidence,
        window=window if offset is not None else None,
        method="xcorr-mouth-motion-vs-audio-change",
        usable_ratio=None if sync is None else sync.overlap_ratio,
        notes=[*notes, "正の値は音声が映像より遅れていることを示す参考値です"]
        if offset is not None
        else notes,
    )
    ctx.metric(
        "lipsync.sync_confidence",
        confidence,
        unit="score",
        window=window if confidence is not None else None,
        method="xcorr-peak-minus-median",
        usable_ratio=mouth_valid,
        notes=notes,
    )


def register_speaking(
    ctx: StageContext,
    regions: list[SpeakingRegion],
    audio_seconds: float | None,
    sync: SyncResult | None,
    duration: float,
    extra_notes: list[str],
) -> None:
    for region in regions:
        ctx.segment(
            "lipsync.speaking",
            region.t0,
            region.t1,
            "speaking",
            data={"mouthActivity": region.mouth_activity},
        )
    notes = list(extra_notes)
    if sync is None:
        ctx.metric(
            "lipsync.subject_speaking_ratio",
            None,
            unit="ratio",
            method="mouth-motion-over-extracted-audio",
            notes=[NO_AUDIO_NOTE],
        )
        return
    if not audio_seconds:
        ctx.metric(
            "lipsync.subject_speaking_ratio",
            None,
            unit="ratio",
            method="mouth-motion-over-extracted-audio",
            notes=["音声のある区間がありません", *notes],
        )
        return
    ratio = min(1.0, total_seconds(regions) / audio_seconds)
    if ratio < LOW_SPEAKING_RATIO:
        notes.append("音声と口の動きが重なる時間が少なめです")
    ctx.metric(
        "lipsync.subject_speaking_ratio",
        ratio,
        unit="ratio",
        window=(0.0, duration),
        method="mouth-motion-over-extracted-audio",
        notes=notes,
    )


def register_vsr(ctx: StageContext, outcome: vsr.VsrOutcome) -> None:
    for sentence in outcome.sentences:
        ctx.segment(
            "lipsync.utterance",
            sentence.t0,
            sentence.t1,
            sentence.text,
            confidence=sentence.confidence,
            data={"language": "en"},
        )
    state = None if outcome.state == "no_speaking" else outcome.state
    ctx.metric(
        "lipsync.vsr_state",
        state,
        unit="category",
        method="auto-avsr" if ctx.models else "none",
        notes=list(dict.fromkeys([*outcome.notes, vsr.VSR_NOTE])),
        detail={"werVsAsr": outcome.wer, "comparedWords": outcome.compared_words},
    )


def analyse(
    ctx: StageContext,
    load: Loader,
    lock: Callable[[], AbstractContextManager[Any]] = heavy_lock,
) -> None:
    prep = ctx.prepare()
    if face_seconds(prep.t, prep.present) < MIN_FACE_SECONDS:
        raise StageSkip("low_quality", "対象者の顔が検出された時間が 5 秒未満のため分析できません")
    duration = float(prep.meta["durationSec"])
    grid = grid_times(duration)
    opening = raw_mouth_opening(prep.present, prep.landmarks, prep.bs("jawOpen"))
    mouth = to_grid(prep.t, opening, grid)
    mouth_activity = activity(mouth)
    mouth_valid = float(np.isfinite(mouth).mean())
    language, asr = speech_inputs(ctx)
    # 元々無音の動画なら読唇を試す。話者の不明な音声を除外した動画とは区別する。
    samples = read_wav(ctx.require_audio()) if prep.meta["hasAudio"] else None

    sync: SyncResult | None = None
    regions: list[SpeakingRegion] = []
    audio_seconds: float | None = None
    notes: list[str] = []
    if samples is not None:
        ctx.progress(0.2, "音声の包絡線を計算中")
        envelope = envelope_on_grid(samples, grid)
        sync = estimate_offset(mouth_activity, change_magnitude(envelope))
        offset = 0.0
        if sync.offset_ms is not None and (sync.confidence or 0.0) >= MIN_SYNC_CONFIDENCE_TO_CORRECT:
            offset = sync.offset_ms / 1000.0
        elif sync.offset_ms is not None:
            notes.append("ずれの信頼度が低いため、ずれの補正をせずに話している区間を求めました")
        if asr:
            audio = audio_from_utterances([(t0, t1) for t0, t1, _ in asr], grid)
        else:
            audio = audio_from_envelope(envelope)
        audio_seconds = float(audio.sum()) / GRID_HZ
        regions = find_regions(mouth_activity, grid, shift_to_mouth_time(audio, offset))
        write_series(ctx, grid, mouth, envelope)
    else:
        write_series(ctx, grid, mouth, None)

    register_sync(ctx, sync, duration, mouth_valid)
    register_speaking(ctx, regions, audio_seconds, sync, duration, notes)

    # B: 読唇。音声が無い動画では、口の動きだけで決めた区間を使う。
    vsr_regions = regions if samples is not None else find_regions(mouth_activity, grid, None)
    outcome = decide_vsr(ctx, prep, vsr_regions, language, asr, load, lock)
    register_vsr(ctx, outcome)
    ctx.progress(1.0, "完了")


def write_series(ctx: StageContext, grid: np.ndarray, mouth: np.ndarray, envelope: np.ndarray | None) -> None:
    audio = np.full(grid.shape, np.nan) if envelope is None else envelope
    ctx.write_timeseries(
        "lipsync.mouth_audio",
        unit="a.u.",
        t=grid,
        series={"mouth": mouth, "audio": audio},
        description="口の開き（jawOpen と唇の距離の平均）と、音声の包絡線（dB、満点を 0）。30Hz",
    )


def decide_vsr(
    ctx: StageContext,
    prep: Any,
    regions: list[SpeakingRegion],
    language: str | None,
    asr: list[tuple[float, float, str]],
    load: Loader,
    lock: Callable[[], AbstractContextManager[Any]],
) -> vsr.VsrOutcome:
    state, notes = vsr.judge(
        language, regions, vsr.eye_distance_px(prep, regions), vsr.frontal_ratio(prep, regions)
    )
    if state is not None:
        return vsr.VsrOutcome(state, notes)
    with lock():
        try:
            recognizer = load(ctx.models_dir)
        except vsr.ModelUnavailable as error:
            return vsr.VsrOutcome("model_unavailable", [str(error)])
        ctx.progress(0.7, "読唇を実行中")
        outcome = vsr.run(prep, Path(ctx.manifest.video_path), regions, recognizer, asr, ctx.progress)
    for name, version, license_, source in getattr(recognizer, "model_info", []):
        ctx.model(name, version, license=license_, source=source)
    return outcome


def main(ctx: StageContext) -> None:
    analyse(ctx, load_recognizer)


if __name__ == "__main__":
    run_stage("lipsync", main)
