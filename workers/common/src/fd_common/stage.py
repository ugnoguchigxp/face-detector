"""段階の起動と結果の書き出し（契約 §4、§6、§11）。"""

from __future__ import annotations

import argparse
import json
import math
import os
import signal
import sys
import traceback
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any

import numpy as np

from fd_common.contract import contract, stage_definition, validation_errors
from fd_common.prepare import PrepareData, load_prepare

ProgressSink = Callable[[float, str], None]


class StageSkip(Exception):  # noqa: N818  契約で決めた名前
    """段階を `skipped` で終える。reason は契約 §6 の理由コード。"""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        if reason not in contract()["reasonCodes"]:
            raise ValueError(f"unknown reason code: {reason}")
        self.reason = reason
        self.message = message


@dataclass(frozen=True)
class Manifest:
    job_id: str
    video_id: str
    video_path: Path
    job_dir: Path
    data_dir: Path
    models_dir: Path
    scopes: tuple[str, ...]
    stages: tuple[str, ...]
    subject_hint: dict[str, float] | None
    language: str


def load_manifest(job_dir: Path) -> Manifest:
    raw = json.loads((job_dir / "manifest.json").read_text(encoding="utf-8"))
    errors = validation_errors("manifest", raw)
    if errors:
        raise ValueError("manifest.json violates the contract: " + "; ".join(errors))
    return Manifest(
        job_id=raw["jobId"],
        video_id=raw["videoId"],
        video_path=Path(raw["videoPath"]),
        # 読み書きの場所は、起動時に渡されたディレクトリ（manifest の jobDir は記録用）。
        job_dir=job_dir,
        data_dir=Path(raw["dataDir"]),
        models_dir=Path(raw["modelsDir"]),
        scopes=tuple(raw["scopes"]),
        stages=tuple(raw["stages"]),
        subject_hint=raw["subjectHint"],
        language=raw["language"],
    )


def clean(value: Any) -> Any:
    """JSON に書ける形にする。numpy の値は Python の値に、NaN と無限大は None にする。"""
    if isinstance(value, np.ndarray):
        return clean(value.tolist())
    if isinstance(value, np.generic):
        return clean(value.item())
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, Mapping):
        return {str(key): clean(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [clean(item) for item in value]
    if isinstance(value, Path):
        return str(value)
    return value


def _number(value: Any, name: str) -> float:
    number = clean(value)
    if isinstance(number, bool) or not isinstance(number, int | float):
        raise ValueError(f"{name} must be a finite number")
    return float(number)


def _confidence(value: Any) -> float | None:
    if value is None:
        return None
    number = _number(value, "confidence")
    if not 0.0 <= number <= 1.0:
        raise ValueError("confidence must be within 0..1")
    return number


def _print_progress(progress: float, note: str) -> None:
    print(json.dumps({"progress": progress, "note": note}, ensure_ascii=False), flush=True)


class StageContext:
    """段階の本体（main）に渡される。結果の登録は必ずこのメソッドで行う。"""

    def __init__(self, stage: str, manifest: Manifest, progress_sink: ProgressSink = _print_progress) -> None:
        self.stage = stage
        self.manifest = manifest
        self.job_dir = manifest.job_dir
        self.stage_dir = manifest.job_dir / "stages" / stage
        self.models_dir = manifest.models_dir / stage
        self._progress_sink = progress_sink
        self._prepare: PrepareData | None = None
        self.metrics: list[dict[str, Any]] = []
        self.segments: list[dict[str, Any]] = []
        self.artifacts: list[dict[str, Any]] = []
        self.models: list[dict[str, str]] = []

    # 入力

    def has_scope(self, scope: str) -> bool:
        return scope in self.manifest.scopes

    def dep_dir(self, stage: str) -> Path:
        """他の段階のディレクトリ（読み取りだけ）。"""
        stage_definition(stage)
        return self.job_dir / "stages" / stage

    def dep_result(self, stage: str) -> dict[str, Any] | None:
        """他の段階の result.json。無い・読めない・`ok` でないなら None。"""
        path = self.dep_dir(stage) / "result.json"
        try:
            result = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return result if isinstance(result, dict) and result.get("status") == "ok" else None

    def prepare(self) -> PrepareData:
        """前処理の出力。初回に読み込み、契約どおりかを確かめる。"""
        if self._prepare is None:
            self._prepare = load_prepare(self.dep_dir("prepare"))
            if not self.has_scope("speech") or self._prepare.meta["faceCountMax"] != 1:
                self._prepare = replace(self._prepare, audio_path=None)
        return self._prepare

    def require_audio(self) -> Path:
        """音声が必要な段階でのみ使う。音声なしの読唇には適用しない。"""
        prep = self.prepare()
        if not prep.meta["hasAudio"]:
            raise StageSkip("no_audio", "この動画には音声がありません")
        if prep.meta["faceCountMax"] != 1:
            raise StageSkip(
                "subject_ambiguous", "対象者だけが映っていることを確認できないため、音声を使いません"
            )
        if prep.audio_path is None:
            raise StageSkip("no_speech", "対象者の口の動きと対応する音声区間がありません")
        return prep.audio_path

    # 進捗

    def progress(self, progress: float, note: str = "") -> None:
        self._progress_sink(min(1.0, max(0.0, float(progress))), note)

    # 結果の登録

    def _own(self, name: str, registry: str) -> None:
        if name not in contract()[registry]:
            raise ValueError(f"{name} is not registered in the contract ({registry})")
        if not name.startswith(f"{self.stage}."):
            raise ValueError(f"{name} does not belong to stage {self.stage}")

    def metric(
        self,
        key: str,
        value: float | int | str | None,
        *,
        unit: str,
        confidence: float | None = None,
        window: tuple[float, float] | None = None,
        method: str,
        usable_ratio: float | None = None,
        notes: Sequence[str] = (),
        detail: Mapping[str, Any] | None = None,
    ) -> None:
        """指標を1つ登録する。

        求められなかった値は None にし、理由を notes に書く（NaN や仮の値を入れない）。
        """
        self._own(key, "metricKeys")
        if unit not in contract()["metricUnits"][key]:
            raise ValueError(f"unit {unit} is not allowed for {key}")
        if any(metric["key"] == key for metric in self.metrics):
            raise ValueError(f"metric {key} is already registered")
        if value is not None and not isinstance(value, str):
            value = _number(value, f"metric {key}")
        self.metrics.append(
            {
                "key": key,
                "value": value,
                "unit": unit,
                "confidence": _confidence(confidence),
                "window": None
                if window is None
                else {"t0": _number(window[0], "window"), "t1": _number(window[1], "window")},
                "method": method,
                "quality": {"usableRatio": _confidence(usable_ratio), "notes": list(notes)},
                "detail": clean(dict(detail or {})),
            }
        )

    def segment(
        self,
        kind: str,
        t0: float,
        t1: float,
        label: str,
        *,
        confidence: float | None = None,
        data: Mapping[str, Any] | None = None,
    ) -> None:
        self._own(kind, "segmentKinds")
        start, end = _number(t0, "t0"), _number(t1, "t1")
        if end < start:
            raise ValueError("segment must not end before it starts")
        self.segments.append(
            {
                "kind": kind,
                "t0": start,
                "t1": end,
                "label": label,
                "confidence": _confidence(confidence),
                "data": clean(dict(data or {})),
            }
        )

    def _resolve(self, path: str) -> Path:
        relative = PurePosixPath(path)
        # 正規化すると変わる書き方（"a//b"、"./a"）も受け付けない（API 側の検証と揃える）。
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or "\\" in path
            or not relative.parts
            or relative.as_posix() != path
        ):
            raise ValueError(f"artifact path must stay inside the stage directory: {path}")
        return self.stage_dir / relative

    def artifact(self, kind: str, name: str, path: str, media_type: str, description: str) -> None:
        """自分のディレクトリに書いたファイルを成果物として登録する。"""
        self._own(name, "artifactNames")
        if kind != contract()["artifactKindByName"][name]:
            raise ValueError(f"artifact {name} must be of kind {contract()['artifactKindByName'][name]}")
        if not self._resolve(path).is_file():
            raise FileNotFoundError(f"artifact file does not exist: {path}")
        if any(artifact["path"] == path for artifact in self.artifacts):
            raise ValueError(f"artifact path {path} is already registered")
        self.artifacts.append(
            {"kind": kind, "name": name, "path": path, "mediaType": media_type, "description": description}
        )

    def write_json(
        self, kind: str, name: str, path: str, value: Any, description: str, *, schema: str | None = None
    ) -> Path:
        """JSON を書いて成果物に登録する。schema（`report` `faceparts` など）を渡すと契約で検証する。"""
        cleaned = clean(value)
        if schema is not None:
            errors = validation_errors(schema, cleaned)
            if errors:
                raise ValueError(f"{path} violates the {schema} contract: " + "; ".join(errors[:5]))
        target = self._resolve(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(cleaned, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        self.artifact(kind, name, path, "application/json", description)
        return target

    def write_text(
        self, kind: str, name: str, path: str, text: str, media_type: str, description: str
    ) -> Path:
        """文字のファイル（Markdown など）を書いて成果物に登録する。"""
        target = self._resolve(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        self.artifact(kind, name, path, media_type, description)
        return target

    def write_timeseries(
        self,
        name: str,
        *,
        unit: str,
        t: Sequence[float] | np.ndarray,
        series: Mapping[str, Sequence[float] | np.ndarray],
        description: str,
        decimals: int = 5,
    ) -> Path:
        """時系列を `<名前>.json` に書いて成果物に登録する。欠測（NaN）は null になる。"""
        times = np.asarray(t, dtype=np.float64)
        if times.ndim != 1 or not np.all(np.isfinite(times)):
            raise ValueError("t must be a 1-D array of finite numbers")
        columns: dict[str, list[float | None]] = {}
        for label, values in series.items():
            column = np.asarray(values, dtype=np.float64)
            if column.shape != times.shape:
                raise ValueError(f"series {label} must have the same length as t")
            columns[label] = clean(np.round(column, decimals))
        value = {
            "version": 1,
            "name": name,
            "unit": unit,
            "t": clean(np.round(times, 4)),
            "series": columns,
        }
        return self.write_json(
            "timeseries", name, f"{name.split('.', 1)[1]}.json", value, description, schema="timeseries"
        )

    def model(self, name: str, version: str, *, license: str, source: str) -> None:
        """使ったモデルを記録する（同じ名前と版は1回だけ）。"""
        entry = {"name": name, "version": version, "license": license, "source": source}
        if entry not in self.models:
            self.models.append(entry)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _result(
    ctx: StageContext, status: str, reason: str | None, message: str | None, started_at: str
) -> dict[str, Any]:
    return {
        "schemaVersion": 1,
        "stage": ctx.stage,
        "status": status,
        "reason": reason,
        "message": message,
        "startedAt": started_at,
        "finishedAt": _now(),
        "models": ctx.models,
        "metrics": ctx.metrics,
        "segments": ctx.segments,
        "artifacts": ctx.artifacts,
    }


def _blocked(ctx: StageContext) -> StageSkip | None:
    """同意項目と必須の入力を確かめる。実行できないなら理由を返す。"""
    definition = stage_definition(ctx.stage)
    missing = [scope for scope in definition["requires"] if not ctx.has_scope(scope)]
    if missing:
        names = "、".join(missing)
        return StageSkip("scope_missing", f"同意されていない項目があるため実行しません: {names}")
    for dependency in definition["dependsOn"]:
        if ctx.dep_result(dependency) is None:
            label = stage_definition(dependency)["label"]
            return StageSkip("dependency_failed", f"「{label}」が完了していないため実行できません。")
    return None


def execute_stage(
    stage: str,
    main: Callable[[StageContext], None],
    job_dir: Path,
    progress_sink: ProgressSink = _print_progress,
) -> dict[str, Any]:
    """段階を実行して result.json を書き、その内容を返す。"""
    stage_definition(stage)
    started_at = _now()
    ctx = StageContext(stage, load_manifest(job_dir), progress_sink)
    # ジョブのディレクトリ自体は作らない。動画が消去された後に、消した場所を作り直さないため。
    ctx.stage_dir.parent.mkdir(exist_ok=True)
    ctx.stage_dir.mkdir(exist_ok=True)
    blocked = _blocked(ctx)
    if blocked is not None:
        result = _result(ctx, "skipped", blocked.reason, blocked.message, started_at)
    else:
        try:
            ctx.progress(0.0, "開始")
            main(ctx)
            result = _result(ctx, "ok", None, None, started_at)
        except StageSkip as skip:
            result = _result(ctx, "skipped", skip.reason, skip.message, started_at)
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            result = _result(ctx, "failed", "crashed", f"{type(error).__name__}: {error}"[:500], started_at)
    errors = validation_errors("stage-result", result)
    if not errors:
        try:
            json.dumps(result, ensure_ascii=False, allow_nan=False)
        except (TypeError, ValueError) as error:
            # detail / data に JSON にできない値（set、bytes など）が入っている。
            errors = [f"result is not JSON serializable: {error}"]
    if errors:
        print("result violates the contract:\n" + "\n".join(errors), file=sys.stderr)
        empty = StageContext(stage, ctx.manifest, progress_sink)
        result = _result(empty, "failed", "invalid_result", "; ".join(errors[:3])[:500], started_at)
    temporary = ctx.stage_dir / "result.json.tmp"
    temporary.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    os.replace(temporary, ctx.stage_dir / "result.json")
    ctx.progress(1.0, "終了")
    return result


def _terminate(_signum: int, _frame: Any) -> None:
    # 中止（SIGTERM）。result.json は書かずに終わる。
    raise SystemExit(143)


def run_stage(stage: str, main: Callable[[StageContext], None], argv: Sequence[str] | None = None) -> None:
    """段階の入口。`python -m fd_<段階> --job-dir <jobDir>` から呼ぶ。"""
    parser = argparse.ArgumentParser(prog=f"fd_{stage}")
    parser.add_argument("--job-dir", required=True, type=Path)
    args = parser.parse_args(argv)
    signal.signal(signal.SIGTERM, _terminate)
    execute_stage(stage, main, args.job_dir.resolve())
