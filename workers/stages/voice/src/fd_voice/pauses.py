"""間の割合。"""

from __future__ import annotations

from collections.abc import Sequence

from fd_voice.intervals import Interval, merge_close

MIN_PAUSE_SECONDS = 0.2


def pause_ratio(intervals: Sequence[Interval]) -> tuple[float, Interval]:
    """最初の発話の開始から最後の発話の終了までで、発話していない時間の割合と、その範囲。

    0.2 秒未満の途切れは発話に含める。発話区間が無い（または長さ 0）なら ValueError。
    """
    blocks = merge_close(intervals, MIN_PAUSE_SECONDS)
    if not blocks:
        raise ValueError("no speech intervals")
    span = Interval(blocks[0].start, blocks[-1].end)
    if span.length <= 0:
        raise ValueError("empty speech span")
    speaking = sum(block.length for block in blocks)
    return min(1.0, max(0.0, 1.0 - speaking / span.length)), span
