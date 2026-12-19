"""数値と時間範囲の書き方。所見・事実の一覧・出力の検査で同じ書き方を使う。"""

from __future__ import annotations


def fmt_num(value: float) -> str:
    """整数に近ければ整数、そうでなければ小数 1 桁。"""
    if abs(value - round(value)) < 0.05:
        return str(round(value))
    return f"{value:.1f}"


def fmt_time(value: float) -> str:
    return f"{value:.1f}"


def fmt_range(t0: float, t1: float) -> str:
    return f"{fmt_time(t0)}〜{fmt_time(t1)} 秒"


def fmt_percent(ratio: float) -> str:
    return f"{fmt_num(ratio * 100)}%"
