"""説明文の材料になる「事実の一覧」を作る（短い日本語の文。数値と単位を含む）。

使うのは、発火した所見と、信頼度が 0.4 以上の主要な指標だけ。人種の推定は含めない
（そもそも `collect` が読まない）。
"""

from __future__ import annotations

from collections.abc import Sequence

from fd_report.collect import Collected, Metric
from fd_report.fmt import fmt_num, fmt_percent
from fd_report.rules import Finding, usable

EXPRESSION_NAMES = {
    "neutral": "中立",
    "happy": "笑顔",
    "sad": "悲しみ",
    "surprise": "驚き",
    "fear": "恐れ",
    "disgust": "嫌悪",
    "anger": "怒り",
    "contempt": "軽蔑",
}


def _usable_number(c: Collected, key: str) -> tuple[Metric, float] | None:
    metric = c.metric(key)
    if metric is None or not usable(metric) or metric.number is None:
        return None
    return metric, metric.number


def metric_facts(c: Collected) -> list[str]:
    facts: list[str] = []
    if item := _usable_number(c, "vitals.heart_rate"):
        facts.append(f"心拍の推定値は {fmt_num(item[1])} 回/分でした。")
    if item := _usable_number(c, "vitals.resp_rate"):
        facts.append(f"呼吸数の推定値は {fmt_num(item[1])} 回/分でした。")
    if item := _usable_number(c, "vitals.blink_rate"):
        facts.append(f"瞬目は {fmt_num(item[1])} 回/分でした。")
    if item := _usable_number(c, "vitals.perclos"):
        facts.append(f"目を閉じている時間の割合は {fmt_percent(item[1])} でした。")
    if item := _usable_number(c, "speech.speech_ratio"):
        facts.append(f"動画全体に占める検出発話の割合は {fmt_percent(item[1])} でした。")
    if item := _usable_number(c, "voice.pitch_mean"):
        facts.append(f"声の高さの中央値は {fmt_num(item[1])} Hz でした。")
    dominant = c.metric("expression.dominant")
    if usable(dominant, numeric=False) and dominant is not None and isinstance(dominant.value, str):
        name = EXPRESSION_NAMES.get(dominant.value)
        if name is not None:
            facts.append(f"表情の分類は「{name}」が最も多く見られました。")
    if item := _usable_number(c, "lipsync.av_offset"):
        facts.append(f"音声と口の動きのずれは {fmt_num(item[1])} ms でした。")
    return facts


def build_facts(c: Collected, findings: Sequence[Finding]) -> list[str]:
    """発火した所見の文と、主要な指標の文。重複は除く。"""
    facts = [finding.statement for finding in findings] + metric_facts(c)
    return list(dict.fromkeys(facts))
