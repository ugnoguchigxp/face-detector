"""段階 `report` の入口。`python -m fd_report --job-dir <jobDir>`。

他の段階の結果から、根拠付きの所見（規則）を作る。モデルは場面の記述と説明文にだけ使い、
モデルが使えなくても、所見は出す（`scene` と `narrative` は null）。
"""

from __future__ import annotations

import sys
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fd_common import StageContext, run_stage
from fd_common.heavy import heavy_lock

from fd_report.collect import collect
from fd_report.describe import Vlm, describe_scene, narrate
from fd_report.facts import build_facts
from fd_report.rules import DISCLAIMER, evaluate
from fd_report.vlm_api import load_vlm

VlmFactory = Callable[[Path], Vlm]
LockFactory = Callable[[], AbstractContextManager[Any]]


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def build_main(vlm_factory: VlmFactory, lock: LockFactory = heavy_lock) -> Callable[[StageContext], None]:
    """モデルの読み込み方と排他の仕方を引数で受ける（試験では偽物を渡す）。"""

    def main(ctx: StageContext) -> None:
        ctx.progress(0.05, "結果を集めています")
        collected = collect(ctx)
        findings = evaluate(collected)
        facts = build_facts(collected, findings)
        ctx.metric(
            "report.finding_count",
            float(len(findings)),
            unit="count",
            method="rules",
            notes=[] if findings else ["所見の規則に当てはまるものはありませんでした"],
        )

        scene = None
        narrative = None
        wants_scene = ctx.has_scope("appearance") and bool(collected.keyframes)
        if wants_scene or facts:
            ctx.progress(0.3, "説明文を作っています")
            with lock():
                try:
                    vlm = vlm_factory(ctx.models_dir)
                except Exception as error:
                    print(f"report: model unavailable ({type(error).__name__})", file=sys.stderr)
                    vlm = None
                if vlm is not None:
                    used = False
                    if wants_scene:
                        try:
                            scene = describe_scene(vlm, collected.keyframes)
                            used = True
                        except Exception as error:
                            print(f"report: scene failed ({type(error).__name__})", file=sys.stderr)
                    try:
                        narrative = narrate(vlm, facts)
                        used = used or bool(facts)
                    except Exception as error:
                        print(f"report: narrative failed ({type(error).__name__})", file=sys.stderr)
                    if used:
                        ctx.model(vlm.name, vlm.version, license=vlm.license, source=vlm.source)

        report = {
            "version": 1,
            "generatedAt": _now(),
            "findings": [finding.to_dict() for finding in findings],
            "scene": scene,
            "narrative": narrative,
            "disclaimer": DISCLAIMER,
        }
        ctx.write_json(
            "report",
            "report.report",
            "report.json",
            report,
            "所見レポート（根拠付きの所見と説明文）",
            schema="report",
        )
        ctx.progress(1.0, "完了")

    return main


main = build_main(load_vlm)


if __name__ == "__main__":
    run_stage("report", main)
