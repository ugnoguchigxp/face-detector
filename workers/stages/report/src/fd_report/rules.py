"""所見の規則。純粋な関数だけ（モデルを使わない）。

各規則は、必要な指標が無い・`null`・信頼度が 0.4 未満なら発火しない。根拠は 1 つ以上付ける。
言い回しは断定しない。人種の推定（ethnicity）は、ここでは参照しない。
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from fd_report.collect import Collected, Metric, Segment, Series
from fd_report.fmt import fmt_num, fmt_percent, fmt_range, fmt_time

DISCLAIMER = "この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。"

MIN_CONFIDENCE = 0.4

# 心拍
REST_LOW_BPM = 60.0
REST_HIGH_BPM = 100.0
HEART_RISE_BPM = 10.0
HEART_RISE_SEC = 5.0
# 緊張と関連することがある変化
TENSION_AU = ("AU04", "AU07")
TENSION_AU_MEAN = 0.3
TENSION_PITCH_SEMITONES = 2.0
TENSION_PITCH_MIN_SEC = 1.0  # 瞬間的な揺れを区間にしないための下限（規則の表に無い補助の値）
TENSION_BLINK_FACTOR = 1.5
TENSION_BLINK_WINDOW_SEC = 10.0
TENSION_BLINK_MIN_COUNT = 2
TENSION_TOLERANCE_SEC = 3.0
# そのほか
PERCLOS_LIMIT = 0.15
BLINK_RATE_LIMIT = 30.0
DARK_CIRCLE_LIMIT = 5.0
HAPPY_SHARE = 0.20
MISMATCH_MIN_OVERLAP_SEC = 1.0
AV_OFFSET_LIMIT_MS = 120.0
AV_CONFIDENCE_LIMIT = 0.5
UNUSABLE_SHARE = 0.30

PLEASANT = frozenset({"happy"})
UNPLEASANT = frozenset({"sad", "anger", "fear", "disgust", "contempt"})

QUALITY_REASON_TEXT = {
    "no_face": "顔が映っていない",
    "face_too_small": "顔が小さい",
    "too_dark": "暗い",
    "too_bright": "明るすぎる",
    "too_much_motion": "動きが大きい",
    "low_fps": "コマ数が少ない",
}


@dataclass(frozen=True)
class Evidence:
    source: str
    text: str
    t0: float | None = None
    t1: float | None = None


@dataclass(frozen=True)
class Finding:
    id: str
    title: str
    statement: str
    confidence: float
    evidence: list[Evidence] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return {
            "id": self.id,
            "title": self.title,
            "statement": self.statement,
            "confidence": self.confidence,
            "evidence": [
                {"source": item.source, "text": item.text, "t0": item.t0, "t1": item.t1}
                for item in self.evidence
            ],
        }


def usable(metric: Metric | None, minimum: float = MIN_CONFIDENCE, *, numeric: bool = True) -> bool:
    """値があり、信頼度が minimum 以上。信頼度が無い指標は、確かさが分からないので使わない。"""
    if metric is None or metric.confidence is None or metric.confidence < minimum:
        return False
    return metric.number is not None if numeric else metric.value is not None


def _num(metric: Metric) -> float:
    assert metric.number is not None
    return metric.number


def _conf(metric: Metric) -> float:
    assert metric.confidence is not None
    return metric.confidence


def _window(metric: Metric) -> tuple[float | None, float | None]:
    return metric.window if metric.window is not None else (None, None)


# ---- 時系列の区間 ----


@dataclass(frozen=True)
class Interval:
    t0: float
    t1: float
    kind: str  # heart / expression / pitch / blink
    confidence: float
    source: str
    text: str


def _runs(t: Sequence[float], flags: Sequence[bool], min_sec: float) -> list[tuple[int, int]]:
    """flags が連続して True の範囲（添字の組）のうち、時間の長さが min_sec 以上のもの。"""
    runs: list[tuple[int, int]] = []
    start: int | None = None
    for index, flag in enumerate([*flags, False]):
        if flag and start is None:
            start = index
        elif not flag and start is not None:
            if t[index - 1] - t[start] >= min_sec:
                runs.append((start, index - 1))
            start = None
    return runs


def _median(values: Sequence[float | None]) -> float | None:
    present = [value for value in values if value is not None]
    return statistics.median(present) if present else None


def heart_rate_rises(series: Series) -> list[tuple[float, float, float, float]]:
    """全体の中央値より 10bpm 以上高い状態が 5 秒以上続く区間。(t0, t1, 中央値, 平均の差) を返す。"""
    bpm = series.values.get("bpm")
    if bpm is None:
        return []
    median = _median(bpm)
    if median is None:
        return []
    flags = [value is not None and value - median >= HEART_RISE_BPM for value in bpm]
    rises = []
    for first, last in _runs(series.t, flags, HEART_RISE_SEC):
        excess = [value - median for value in bpm[first : last + 1] if value is not None]
        rises.append((series.t[first], series.t[last], median, sum(excess) / len(excess)))
    return rises


def pitch_rises(series: Series) -> list[tuple[float, float, float, float]]:
    """声の高さが全体の中央値より 2 半音以上高い区間。(t0, t1, 中央値 Hz, 平均の差 半音)。"""
    f0 = series.values.get("f0Hz")
    if f0 is None:
        return []
    voiced = [value if value is not None and value > 0 else None for value in f0]
    median = _median(voiced)
    if median is None:
        return []

    def semitones(value: float) -> float:
        return 12.0 * math.log2(value / median)

    flags = [value is not None and semitones(value) >= TENSION_PITCH_SEMITONES for value in voiced]
    rises = []
    for first, last in _runs(series.t, flags, TENSION_PITCH_MIN_SEC):
        diffs = [semitones(value) for value in voiced[first : last + 1] if value is not None]
        rises.append((series.t[first], series.t[last], median, sum(diffs) / len(diffs)))
    return rises


def _series_mean(series: Series, name: str, t0: float, t1: float) -> float | None:
    column = series.values.get(name)
    if column is None:
        return None
    picked = [
        value for time, value in zip(series.t, column, strict=True) if value is not None and t0 <= time <= t1
    ]
    return sum(picked) / len(picked) if picked else None


def tension_au_episodes(c: Collected) -> list[tuple[Segment, str, float]]:
    """AU04 か AU07 の平均が 0.3 以上の表情の区間。(区間, AU の名前, 平均)。"""
    if c.au is None:
        return []
    found = []
    for episode in c.segs("expression.episode"):
        if episode.confidence is None or episode.confidence < MIN_CONFIDENCE:
            continue
        means = [(name, _series_mean(c.au, name, episode.t0, episode.t1)) for name in TENSION_AU]
        means = [(name, mean) for name, mean in means if mean is not None and mean >= TENSION_AU_MEAN]
        if means:
            name, mean = max(means, key=lambda item: item[1])
            found.append((episode, name, mean))
    return found


def blink_bursts(c: Collected, mean_rate: float) -> list[tuple[float, float, int]]:
    """瞬目が全体の平均の 1.5 倍以上の区間。(最初の瞬目, 最後の瞬目, 回数)。"""
    if not c.blink_times or c.duration_sec is None or mean_rate <= 0:
        return []
    window = TENSION_BLINK_WINDOW_SEC
    starts = [float(s) for s in range(0, max(int(c.duration_sec - window), 0) + 1)]
    groups: list[list[float]] = []  # [窓の始まり, 窓の終わり]
    for start in starts:
        inside = [t for t in c.blink_times if start <= t < start + window]
        rate = len(inside) / window * 60.0
        if len(inside) >= TENSION_BLINK_MIN_COUNT and rate >= TENSION_BLINK_FACTOR * mean_rate:
            if groups and start <= groups[-1][1]:
                groups[-1][1] = start + window
            else:
                groups.append([start, start + window])
    bursts = []
    for begin, end in groups:
        inside = [t for t in c.blink_times if begin <= t < end]
        bursts.append((min(inside), max(inside), len(inside)))
    return bursts


def tension_intervals(c: Collected) -> list[Interval]:
    found: list[Interval] = []
    heart = c.metric("vitals.heart_rate")
    if usable(heart) and heart is not None and c.heart_rate is not None:
        for t0, t1, median, excess in heart_rate_rises(c.heart_rate):
            found.append(
                Interval(
                    t0,
                    t1,
                    "heart",
                    _conf(heart),
                    "vitals.heart_rate",
                    f"心拍が全体の中央値（{fmt_num(median)} bpm）より平均 {fmt_num(excess)} bpm 高い区間（{fmt_range(t0, t1)}）",
                )
            )
    for episode, name, mean in tension_au_episodes(c):
        found.append(
            Interval(
                episode.t0,
                episode.t1,
                "expression",
                episode.confidence or 0.0,
                "expression.episode",
                f"眉や目元に力が入るような表情の動き（{name} の平均 {mean:.2f}、{fmt_range(episode.t0, episode.t1)}）",
            )
        )
    pitch = c.metric("voice.pitch_mean")
    if usable(pitch) and pitch is not None and c.pitch is not None:
        for t0, t1, median, diff in pitch_rises(c.pitch):
            if not subject_spoke(c, t0, t1):
                continue
            found.append(
                Interval(
                    t0,
                    t1,
                    "pitch",
                    _conf(pitch),
                    "voice.pitch_mean",
                    f"声の高さが全体の中央値（{fmt_num(median)} Hz）より平均 {fmt_num(diff)} 半音高い区間（{fmt_range(t0, t1)}）",
                )
            )
    blink = c.metric("vitals.blink_rate")
    if usable(blink) and blink is not None:
        for t0, t1, count in blink_bursts(c, _num(blink)):
            found.append(
                Interval(
                    t0,
                    t1,
                    "blink",
                    _conf(blink),
                    "vitals.blink_rate",
                    f"瞬目が全体の平均（{fmt_num(_num(blink))} 回/分）の 1.5 倍以上の区間（{fmt_range(t0, t1)}、{count} 回）",
                )
            )
    return found


def subject_spoke(c: Collected, t0: float, t1: float) -> bool:
    """映っている本人の口が動いていた区間（lipsync.speaking）に重なるか。

    声の高さ・声の調子は、音声全体から作られる。画面の外の人の声を本人の所見の根拠にしないために、
    声を使う所見はこの確認を通す。口の動きの結果が無いときは、だれの声か分からないので使わない。
    """
    return any(min(t1, speaking.t1) - max(t0, speaking.t0) > 0 for speaking in c.segs("lipsync.speaking"))


KIND_TEXT = {
    "heart": "心拍の上昇",
    "expression": "眉や目元の表情の動き",
    "pitch": "声の高さの上昇",
    "blink": "瞬目の増加",
}


def tension_clusters(intervals: Sequence[Interval]) -> list[list[Interval]]:
    """±3 秒以内で重なる区間をまとめ、2 種類以上の兆候を含むものだけを返す。"""
    ordered = sorted(intervals, key=lambda item: (item.t0, item.t1))
    clusters: list[list[Interval]] = []
    reach = -math.inf
    for item in ordered:
        if clusters and item.t0 - TENSION_TOLERANCE_SEC <= reach:
            clusters[-1].append(item)
        else:
            clusters.append([item])
            reach = -math.inf
        reach = max(reach, item.t1)
    return [cluster for cluster in clusters if len({item.kind for item in cluster}) >= 2]


# ---- 規則 ----


def heart_rate_reference(c: Collected) -> Finding | None:
    metric = c.metric("vitals.heart_rate")
    if metric is None or not usable(metric):
        return None
    bpm = _num(metric)
    if bpm < REST_LOW_BPM:
        place = "下にあります"
    elif bpm > REST_HIGH_BPM:
        place = "上にあります"
    else:
        place = "中にあります"
    t0, t1 = _window(metric)
    range_text = f"{fmt_range(t0, t1)}、" if t0 is not None and t1 is not None else ""
    return Finding(
        id="heart_rate_reference",
        title="心拍の参考値",
        statement=(
            f"心拍は {fmt_num(bpm)} 回/分前後で、安静時の一般的な範囲"
            f"（{fmt_num(REST_LOW_BPM)}〜{fmt_num(REST_HIGH_BPM)} 回/分）の{place}（参考値）。"
        ),
        confidence=_conf(metric),
        evidence=[
            Evidence(
                "vitals.heart_rate",
                f"心拍 {fmt_num(bpm)} bpm（{range_text}信頼度 {_conf(metric):.2f}）",
                t0,
                t1,
            )
        ],
    )


def heart_rate_rise(c: Collected) -> Finding | None:
    metric = c.metric("vitals.heart_rate")
    if not usable(metric) or metric is None or c.heart_rate is None:
        return None
    rises = heart_rate_rises(c.heart_rate)
    if not rises:
        return None
    ranges = "、".join(fmt_range(t0, t1) for t0, t1, _, _ in rises[:3])
    return Finding(
        id="heart_rate_rise",
        title="心拍が高めの区間",
        statement=f"{ranges}の区間で、心拍が平均より高い状態が見られます（参考値）。",
        confidence=_conf(metric),
        evidence=[
            Evidence(
                "vitals.heart_rate",
                f"心拍が全体の中央値（{fmt_num(median)} bpm）より平均 {fmt_num(excess)} bpm 高い区間（{fmt_range(t0, t1)}）",
                t0,
                t1,
            )
            for t0, t1, median, excess in rises
        ],
    )


def tension_signs(c: Collected) -> Finding | None:
    clusters = tension_clusters(tension_intervals(c))
    if not clusters:
        return None
    members = [item for cluster in clusters for item in cluster]
    ranges = "、".join(
        fmt_range(min(item.t0 for item in cluster), max(item.t1 for item in cluster))
        for cluster in clusters[:3]
    )
    kinds = "、".join(dict.fromkeys(KIND_TEXT[item.kind] for item in members))
    return Finding(
        id="tension_signs",
        title="緊張と関連することがある変化",
        statement=f"{ranges}付近に、緊張と関連することがある変化が複数（{kinds}）見られます（参考値）。",
        confidence=min(item.confidence for item in members),
        evidence=[Evidence(item.source, item.text, item.t0, item.t1) for item in members],
    )


def fatigue_signs(c: Collected) -> Finding | None:
    perclos = c.metric("vitals.perclos")
    blink = c.metric("vitals.blink_rate")
    evidence: list[Evidence] = []
    confidences: list[float] = []
    parts: list[str] = []
    if usable(perclos) and perclos is not None and _num(perclos) >= PERCLOS_LIMIT:
        t0, t1 = _window(perclos)
        evidence.append(
            Evidence(
                "vitals.perclos",
                f"目を閉じている時間の割合 {fmt_percent(_num(perclos))}（信頼度 {_conf(perclos):.2f}）",
                t0,
                t1,
            )
        )
        confidences.append(_conf(perclos))
        parts.append("目を閉じている時間の割合が高めです。")
    if usable(blink) and blink is not None and _num(blink) >= BLINK_RATE_LIMIT:
        t0, t1 = _window(blink)
        evidence.append(
            Evidence(
                "vitals.blink_rate",
                f"瞬目 {fmt_num(_num(blink))} 回/分（信頼度 {_conf(blink):.2f}）",
                t0,
                t1,
            )
        )
        confidences.append(_conf(blink))
        parts.append("瞬目の回数が多めです。")
    if not evidence:
        return None
    return Finding(
        id="fatigue_signs",
        title="眠気や疲れと関連することがある変化",
        statement="".join(parts) + "眠気や疲れと関連することがあります（参考値）。",
        confidence=min(confidences),
        evidence=evidence,
    )


def dark_circle_note(c: Collected) -> Finding | None:
    metric = c.metric("appearance.dark_circle")
    if not usable(metric) or metric is None or _num(metric) < DARK_CIRCLE_LIMIT:
        return None
    return Finding(
        id="dark_circle_note",
        title="目の下の明るさ",
        statement=(
            f"目の下が頬より暗く映っています（明るさの差 ΔL* {fmt_num(_num(metric))}。"
            "照明や影の影響を受けます）。"
        ),
        confidence=_conf(metric),
        evidence=[
            Evidence(
                "appearance.dark_circle",
                f"目の下と頬の明るさの差 ΔL* {fmt_num(_num(metric))}（信頼度 {_conf(metric):.2f}）",
            )
        ],
    )


def positive_expression(c: Collected) -> Finding | None:
    if c.present_sec is None or c.present_sec <= 0:
        return None
    episodes = [
        episode
        for episode in c.segs("expression.episode")
        if episode.label == "happy"
        and episode.confidence is not None
        and episode.confidence >= MIN_CONFIDENCE
    ]
    total = sum(max(episode.t1 - episode.t0, 0.0) for episode in episodes)
    if not episodes or total / c.present_sec < HAPPY_SHARE:
        return None
    share = total / c.present_sec
    return Finding(
        id="positive_expression",
        title="笑顔に分類される表情",
        statement=f"笑顔に分類される表情が多く見られます（顔が映っていた時間の {fmt_percent(share)}、参考値）。",
        confidence=min(episode.confidence or 0.0 for episode in episodes),
        evidence=[
            Evidence(
                "expression.episode",
                f"笑顔に分類される区間（{fmt_range(episode.t0, episode.t1)}、信頼度 {episode.confidence or 0.0:.2f}）",
                episode.t0,
                episode.t1,
            )
            for episode in episodes
        ],
    )


def _group(label: str) -> str | None:
    if label in PLEASANT:
        return "pleasant"
    if label in UNPLEASANT:
        return "unpleasant"
    return None


def voice_face_mismatch(c: Collected) -> Finding | None:
    pairs: list[tuple[Segment, Segment, float, float]] = []
    for face in c.segs("expression.episode"):
        for voice in c.segs("voice.emotion"):
            if any(item.confidence is None or item.confidence < MIN_CONFIDENCE for item in (face, voice)):
                continue
            face_group, voice_group = _group(face.label), _group(voice.label)
            if face_group is None or voice_group is None or face_group == voice_group:
                continue
            start, end = max(face.t0, voice.t0), min(face.t1, voice.t1)
            if end - start >= MISMATCH_MIN_OVERLAP_SEC and subject_spoke(c, start, end):
                pairs.append((face, voice, start, end))
    if not pairs:
        return None
    ranges = "、".join(fmt_range(start, end) for _, _, start, end in pairs[:3])
    evidence: list[Evidence] = []
    for face, voice, start, end in pairs:
        evidence.append(
            Evidence(
                "expression.episode",
                f"表情の分類 {face.label}（{fmt_range(start, end)}で重なり）",
                start,
                end,
            )
        )
        evidence.append(
            Evidence(
                "voice.emotion",
                f"声の調子の分類 {voice.label}（{fmt_range(start, end)}で重なり）",
                start,
                end,
            )
        )
    return Finding(
        id="voice_face_mismatch",
        title="表情と声の調子の分類の不一致",
        statement=f"{ranges}に、表情と声の調子の分類が一致しない区間があります（参考値）。",
        confidence=min(min(face.confidence or 0.0, voice.confidence or 0.0) for face, voice, _, _ in pairs),
        evidence=evidence,
    )


def av_offset_note(c: Collected) -> Finding | None:
    metric = c.metric("lipsync.av_offset")
    if not usable(metric, AV_CONFIDENCE_LIMIT) or metric is None or abs(_num(metric)) < AV_OFFSET_LIMIT_MS:
        return None
    sync = c.metric("lipsync.sync_confidence")
    if sync is not None and sync.number is not None and sync.number < AV_CONFIDENCE_LIMIT:
        return None
    offset = _num(metric)
    direction = "音声が遅れている" if offset > 0 else "音声が先に聞こえている"
    return Finding(
        id="av_offset_note",
        title="音声と映像のずれ",
        statement=f"音声と映像に約 {fmt_num(abs(offset))} ms のずれがあります（{direction}ように見えます）。",
        confidence=_conf(metric),
        evidence=[
            Evidence(
                "lipsync.av_offset",
                f"音声と口の動きのずれ {fmt_num(offset)} ms（信頼度 {_conf(metric):.2f}）",
            )
        ],
    )


def low_quality_note(c: Collected) -> Finding | None:
    if c.unusable_sec is None or not c.quality_total_sec:
        return None
    share = c.unusable_sec / c.quality_total_sec
    if share < UNUSABLE_SHARE:
        return None
    reasons = "、".join(
        QUALITY_REASON_TEXT.get(reason, reason)
        for reason, _ in sorted(c.unusable_reasons.items(), key=lambda item: -item[1])
    )
    reason_text = f"（主な理由: {reasons}）" if reasons else ""
    return Finding(
        id="low_quality_note",
        title="測定できない区間",
        statement="明るさ・顔の大きさ・動きのため、測定できない区間が多くあります" + reason_text + "。",
        confidence=1.0,  # 前処理が決めた判定そのもの（推定ではない）
        evidence=[
            Evidence(
                "prepare.unusable",
                f"使えない区間が全体の {fmt_percent(share)}"
                f"（{fmt_time(c.unusable_sec)} 秒 / {fmt_time(c.quality_total_sec)} 秒）",
            )
        ],
    )


Rule = Callable[[Collected], Finding | None]

RULES: tuple[tuple[str, Rule], ...] = (
    ("heart_rate_reference", heart_rate_reference),
    ("heart_rate_rise", heart_rate_rise),
    ("tension_signs", tension_signs),
    ("fatigue_signs", fatigue_signs),
    ("dark_circle_note", dark_circle_note),
    ("positive_expression", positive_expression),
    ("voice_face_mismatch", voice_face_mismatch),
    ("av_offset_note", av_offset_note),
    ("low_quality_note", low_quality_note),
)


def evaluate(c: Collected) -> list[Finding]:
    return [finding for _, rule in RULES if (finding := rule(c)) is not None]
