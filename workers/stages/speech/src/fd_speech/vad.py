"""発話区間の整形（純粋な計算）。VAD の確率の列 → 認識にかける区間。"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass

SAMPLE_RATE = 16000
CHUNK_SAMPLES = 512  # silero-vad が1回に見るサンプル数（32ms）
CHUNK_SECONDS = CHUNK_SAMPLES / SAMPLE_RATE

ON_THRESHOLD = 0.5
OFF_THRESHOLD = 0.35
MIN_SPEECH_SECONDS = 0.2
MERGE_GAP_SECONDS = 0.3  # これ未満の無音は結合する
PADDING_SECONDS = 0.2
MAX_REGION_SECONDS = 30.0


@dataclass(frozen=True)
class Region:
    start: float
    end: float

    @property
    def length(self) -> float:
        return self.end - self.start


def raw_runs(probabilities: Sequence[float]) -> list[Region]:
    """確率の列から、ヒステリシス（開始 0.5 以上、終了 0.35 未満）で発話の連なりを取り出す。"""
    runs: list[Region] = []
    begin: int | None = None
    for index, probability in enumerate(probabilities):
        if begin is None:
            if probability >= ON_THRESHOLD:
                begin = index
        elif probability < OFF_THRESHOLD:
            runs.append(Region(begin * CHUNK_SECONDS, index * CHUNK_SECONDS))
            begin = None
    if begin is not None:
        runs.append(Region(begin * CHUNK_SECONDS, len(probabilities) * CHUNK_SECONDS))
    return runs


def merge(regions: Iterable[Region], max_gap: float) -> list[Region]:
    """間隔が max_gap 未満の区間を結合する（重なっている区間も結合する）。"""
    merged: list[Region] = []
    for region in sorted(regions, key=lambda item: item.start):
        if merged and region.start - merged[-1].end < max_gap:
            merged[-1] = Region(merged[-1].start, max(merged[-1].end, region.end))
        else:
            merged.append(region)
    return merged


def split_long(regions: Iterable[Region], max_length: float = MAX_REGION_SECONDS) -> list[Region]:
    """max_length を超える区間を、同じ長さの断片に分ける。"""
    pieces: list[Region] = []
    for region in regions:
        count = 1
        while region.length / count > max_length:
            count += 1
        size = region.length / count
        for index in range(count):
            end = region.end if index == count - 1 else region.start + size * (index + 1)
            pieces.append(Region(region.start + size * index, end))
    return pieces


def shape_regions(probabilities: Sequence[float], duration: float) -> list[Region]:
    """VAD の確率 → 認識にかける区間。

    短い無音（0.3 秒未満）の結合、短すぎる発話（0.2 秒未満）の除去、前後 0.2 秒の余白、
    動画の長さへの切り詰め、30 秒を超える区間の分割を行う。
    """
    runs = [
        run for run in merge(raw_runs(probabilities), MERGE_GAP_SECONDS) if run.length >= MIN_SPEECH_SECONDS
    ]
    padded = [
        Region(max(0.0, run.start - PADDING_SECONDS), min(duration, run.end + PADDING_SECONDS))
        for run in runs
    ]
    # 余白で重なった区間は1つにする（間隔が 0 以下 = 重なり・接触）。
    joined = merge(padded, 1e-9)
    return split_long([region for region in joined if region.length > 0])


def total_length(regions: Iterable[Region]) -> float:
    return sum(region.length for region in regions)
