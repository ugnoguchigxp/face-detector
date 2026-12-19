from __future__ import annotations

from collections.abc import Sequence
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from fd_report.collect import Collected, Metric, Segment, Series


def metric(key: str, value: float | str | None, confidence: float | None = 0.8, window=(0.0, 19.0)) -> Metric:
    return Metric(key=key, value=value, confidence=confidence, window=window, detail={})


def segment(
    kind: str, t0: float, t1: float, label: str, confidence: float | None = 0.8, **data: Any
) -> Segment:
    return Segment(kind=kind, t0=t0, t1=t1, label=label, confidence=confidence, data=data)


def collected(
    *metrics: Metric, segments: Sequence[Segment] = (), speaking: bool = True, **fields: Any
) -> Collected:
    """規則への入力。既定では、映っている本人が終始話していた（口が動いていた）ことにする。"""
    always = [Segment("lipsync.speaking", 0.0, 3600.0, "speaking", None, {})] if speaking else []
    return Collected(metrics={item.key: item for item in metrics}, segments=[*segments, *always], **fields)


def series(t: Sequence[float], **columns: Sequence[float | None]) -> Series:
    return Series(t=list(t), values={name: list(column) for name, column in columns.items()})


class FakeVlm:
    """モデルの偽物。呼び出しを記録し、決めた文章を返す。"""

    name = "fake-vlm"
    version = "0"
    license = "MIT"
    source = "https://example.invalid/fake"

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.calls: list[tuple[str, list[Path], int]] = []

    def generate(self, prompt: str, images: Sequence[Path], max_tokens: int) -> str:
        self.calls.append((prompt, list(images), max_tokens))
        reply = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(reply, Exception):
            raise reply
        return reply


def no_lock():
    return nullcontext()
