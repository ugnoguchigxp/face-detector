"""他の段階の結果を読み、所見の規則が扱いやすい形にまとめる。

どの段階の結果も無いことがある（同意項目が無い・スキップ・失敗）。ここでは何が欠けても例外にせず、
欠けているものは「無い」として表す。`ethnicity`（人種の推定）は、読む段階の一覧に含めない。
"""

from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

import numpy as np
from fd_common import StageContext

# 所見の材料にしてよい段階。ethnicity と faceparts は使わない（契約 §3）。
READ_STAGES = ("speech", "vitals", "appearance", "expression", "voice", "lipsync")

BLINK_ON = 0.5
BLINK_OFF = 0.3


@dataclass(frozen=True)
class Metric:
    key: str
    value: float | str | None
    confidence: float | None
    window: tuple[float, float] | None
    detail: dict[str, Any]

    @property
    def number(self) -> float | None:
        if isinstance(self.value, bool) or not isinstance(self.value, int | float):
            return None
        return float(self.value) if math.isfinite(self.value) else None


@dataclass(frozen=True)
class Segment:
    kind: str
    t0: float
    t1: float
    label: str
    confidence: float | None
    data: dict[str, Any]


@dataclass(frozen=True)
class Series:
    t: list[float]
    values: dict[str, list[float | None]]


@dataclass
class Collected:
    scopes: frozenset[str] = frozenset()
    metrics: dict[str, Metric] = field(default_factory=dict)
    segments: list[Segment] = field(default_factory=list)
    heart_rate: Series | None = None
    au: Series | None = None
    pitch: Series | None = None
    blink_times: list[float] = field(default_factory=list)
    duration_sec: float | None = None
    present_sec: float | None = None
    unusable_sec: float | None = None
    quality_total_sec: float | None = None
    unusable_reasons: dict[str, int] = field(default_factory=dict)
    keyframes: list[Path] = field(default_factory=list)

    def metric(self, key: str) -> Metric | None:
        return self.metrics.get(key)

    def segs(self, kind: str) -> list[Segment]:
        return [segment for segment in self.segments if segment.kind == kind]


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return float(value)


def _log(message: str) -> None:
    # 標準出力は進捗専用。内容（文面・画像の場所）は書かず、種類だけを標準エラーへ。
    print(f"report: {message}", file=sys.stderr)


def parse_metrics(result: dict[str, Any]) -> dict[str, Metric]:
    found: dict[str, Metric] = {}
    for item in result.get("metrics") or []:
        if not isinstance(item, dict) or not isinstance(item.get("key"), str):
            continue
        value = item.get("value")
        if not isinstance(value, str):
            value = _number(value)
        window = item.get("window")
        t0, t1 = (
            (_number(window.get("t0")), _number(window.get("t1")))
            if isinstance(window, dict)
            else (None, None)
        )
        detail = item.get("detail")
        found[item["key"]] = Metric(
            key=item["key"],
            value=value,
            confidence=_number(item.get("confidence")),
            window=(t0, t1) if t0 is not None and t1 is not None else None,
            detail=detail if isinstance(detail, dict) else {},
        )
    return found


def parse_segments(result: dict[str, Any]) -> list[Segment]:
    found: list[Segment] = []
    for item in result.get("segments") or []:
        if not isinstance(item, dict):
            continue
        t0, t1 = _number(item.get("t0")), _number(item.get("t1"))
        if t0 is None or t1 is None or not isinstance(item.get("kind"), str):
            continue
        data = item.get("data")
        found.append(
            Segment(
                kind=item["kind"],
                t0=t0,
                t1=t1,
                label=str(item.get("label", "")),
                confidence=_number(item.get("confidence")),
                data=data if isinstance(data, dict) else {},
            )
        )
    return found


def parse_series(raw: Any) -> Series | None:
    """時系列の JSON（契約 §6）を読む。形が違えば None。"""
    if (
        not isinstance(raw, dict)
        or not isinstance(raw.get("t"), list)
        or not isinstance(raw.get("series"), dict)
    ):
        return None
    t = [_number(value) for value in raw["t"]]
    if any(value is None for value in t):
        return None
    values: dict[str, list[float | None]] = {}
    for name, column in raw["series"].items():
        if not isinstance(column, list) or len(column) != len(t):
            return None
        values[str(name)] = [_number(value) for value in column]
    return Series(t=[float(value) for value in t if value is not None], values=values)


def _artifact_path(directory: Path, relative: Any) -> Path | None:
    if not isinstance(relative, str):
        return None
    pure = PurePosixPath(relative)
    if pure.is_absolute() or ".." in pure.parts or not pure.parts:
        return None
    return directory / pure


def _read_json(path: Path | None) -> Any:
    if path is None:
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _load_series(ctx: StageContext, stage: str, name: str, result: dict[str, Any]) -> Series | None:
    for artifact in result.get("artifacts") or []:
        if (
            isinstance(artifact, dict)
            and artifact.get("name") == name
            and artifact.get("kind") == "timeseries"
        ):
            return parse_series(_read_json(_artifact_path(ctx.dep_dir(stage), artifact.get("path"))))
    return None


def detect_blinks(t: np.ndarray, closure: np.ndarray) -> list[float]:
    """目の閉じ具合（0〜1。欠測は NaN）から、瞬目の時刻（閉じ具合が最大になった時刻）を求める。"""
    events: list[float] = []
    peak_value = -1.0
    peak_time = 0.0
    closed = False
    for time, value in zip(t.tolist(), closure.tolist(), strict=True):
        if math.isnan(value):
            closed = False
            peak_value = -1.0
            continue
        if not closed and value >= BLINK_ON:
            closed = True
            peak_value, peak_time = value, time
        elif closed:
            if value > peak_value:
                peak_value, peak_time = value, time
            if value < BLINK_OFF:
                events.append(peak_time)
                closed = False
                peak_value = -1.0
    if closed:
        events.append(peak_time)
    return events


def _blink_times(ctx: StageContext) -> list[float]:
    prep = ctx.prepare()
    closure = (prep.bs("eyeBlinkLeft") + prep.bs("eyeBlinkRight")) / 2.0
    closure = np.where(prep.present, closure, np.nan)
    return detect_blinks(np.asarray(prep.t, dtype=float), np.asarray(closure, dtype=float))


def _read_prepare(ctx: StageContext, collected: Collected) -> None:
    directory = ctx.dep_dir("prepare")
    meta = _read_json(directory / "meta.json")
    if isinstance(meta, dict):
        duration = _number(meta.get("durationSec"))
        ratio = _number(meta.get("subjectPresentRatio"))
        collected.duration_sec = duration
        if duration is not None and ratio is not None:
            collected.present_sec = duration * ratio
    quality = _read_json(directory / "quality.json")
    if isinstance(quality, dict) and isinstance(quality.get("segments"), list):
        total = 0.0
        unusable = 0.0
        reasons: dict[str, int] = {}
        for item in quality["segments"]:
            if not isinstance(item, dict):
                continue
            t0, t1 = _number(item.get("t0")), _number(item.get("t1"))
            if t0 is None or t1 is None or t1 <= t0:
                continue
            total += t1 - t0
            if item.get("usable") is False:
                unusable += t1 - t0
                for reason in item.get("reasons") or []:
                    if isinstance(reason, str):
                        reasons[reason] = reasons.get(reason, 0) + 1
        if total > 0:
            collected.quality_total_sec = total
            collected.unusable_sec = unusable
            collected.unusable_reasons = reasons
    collected.keyframes = sorted((directory / "keyframes").glob("kf_*.jpg"))


def collect(ctx: StageContext) -> Collected:
    """読めるものだけを集める。何も無ければ空の `Collected`。"""
    collected = Collected(scopes=frozenset(ctx.manifest.scopes))
    results: dict[str, dict[str, Any]] = {}
    for stage in READ_STAGES:
        result = ctx.dep_result(stage)
        if result is None:
            continue
        results[stage] = result
        collected.metrics.update(parse_metrics(result))
        collected.segments.extend(parse_segments(result))
    try:
        _read_prepare(ctx, collected)
    except Exception as error:  # 前処理の補助情報が読めなくても、他の所見は出す
        _log(f"prepare data unreadable ({type(error).__name__})")
    if "vitals" in results:
        collected.heart_rate = _load_series(ctx, "vitals", "vitals.heart_rate", results["vitals"])
        try:
            collected.blink_times = _blink_times(ctx)
        except Exception as error:
            _log(f"blink detection skipped ({type(error).__name__})")
    if "expression" in results:
        collected.au = _load_series(ctx, "expression", "expression.au", results["expression"])
    if "voice" in results:
        collected.pitch = _load_series(ctx, "voice", "voice.pitch", results["voice"])
    return collected
