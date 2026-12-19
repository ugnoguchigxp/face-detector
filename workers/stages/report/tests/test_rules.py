"""所見の規則: 規則ごとに、発火する入力と発火しない入力（指標なし・null・信頼度不足）。"""

from __future__ import annotations

import pytest
from conftest import collected, metric, segment, series

from fd_report.collect import Collected
from fd_report.rules import (
    RULES,
    av_offset_note,
    dark_circle_note,
    evaluate,
    fatigue_signs,
    heart_rate_reference,
    heart_rate_rise,
    low_quality_note,
    positive_expression,
    tension_signs,
    usable,
    voice_face_mismatch,
)


def _rule(rule_id: str):
    return dict(RULES)[rule_id]


# 指標が 1 つで決まる規則: (規則, 指標の key, 発火する値, 発火しない値)
SINGLE_METRIC_RULES = [
    (heart_rate_reference, "vitals.heart_rate", 72.0, None),
    (dark_circle_note, "appearance.dark_circle", 6.0, 4.9),
    (av_offset_note, "lipsync.av_offset", 150.0, 119.0),
]


@pytest.mark.parametrize(("rule", "key", "firing", "quiet"), SINGLE_METRIC_RULES)
def test_single_metric_rules_fire_and_stay_quiet(rule, key, firing, quiet) -> None:
    finding = rule(collected(metric(key, firing, 0.8)))
    assert finding is not None
    assert finding.evidence
    assert finding.confidence == 0.8
    # 指標なし、null、信頼度不足、信頼度なし
    assert rule(Collected()) is None
    assert rule(collected(metric(key, None, 0.8))) is None
    assert rule(collected(metric(key, firing, 0.39))) is None
    assert rule(collected(metric(key, firing, None))) is None
    if quiet is not None:
        assert rule(collected(metric(key, quiet, 0.8))) is None


def test_usable_threshold_and_string_values() -> None:
    assert usable(metric("a", 1.0, 0.4))
    assert not usable(metric("a", 1.0, 0.3999))
    assert not usable(metric("a", "x", 0.9))
    assert usable(metric("a", "x", 0.9), numeric=False)
    assert not usable(None)


@pytest.mark.parametrize(
    ("bpm", "phrase"),
    [
        (55.0, "の下にあります"),
        (60.0, "の中にあります"),
        (100.0, "の中にあります"),
        (101.0, "の上にあります"),
    ],
)
def test_heart_rate_reference_position(bpm: float, phrase: str) -> None:
    finding = heart_rate_reference(collected(metric("vitals.heart_rate", bpm)))
    assert finding is not None
    assert phrase in finding.statement
    assert "参考値" in finding.statement


def test_heart_rate_reference_without_window() -> None:
    finding = heart_rate_reference(collected(metric("vitals.heart_rate", 72.0, window=None)))
    assert finding is not None
    assert finding.evidence[0].t0 is None


# ---- 心拍の上昇 ----

HR_T = [0.0, 5.0, 10.0, 15.0, 20.0, 25.0]


def _hr(bpm: list[float | None]) -> Collected:
    return collected(metric("vitals.heart_rate", 72.0), heart_rate=series(HR_T, bpm=bpm))


def test_heart_rate_rise_fires_for_five_seconds_above_median_plus_ten() -> None:
    finding = heart_rate_rise(_hr([70, 70, 70, 85, 85, 70]))
    assert finding is not None
    assert "15.0〜20.0 秒" in finding.statement
    assert (finding.evidence[0].t0, finding.evidence[0].t1) == (15.0, 20.0)
    assert finding.confidence == 0.8


def test_heart_rate_rise_not_for_short_or_small_rise() -> None:
    assert heart_rate_rise(_hr([70, 70, 70, 85, 70, 70])) is None  # 0 秒の幅（1 点だけ）
    assert heart_rate_rise(_hr([70, 70, 70, 79, 79, 70])) is None  # 差が 10bpm 未満
    assert heart_rate_rise(_hr([70, 85, None, 85, 70, 70])) is None  # 欠測で途切れる


def test_heart_rate_rise_needs_series_and_confident_metric() -> None:
    assert heart_rate_rise(Collected()) is None
    assert heart_rate_rise(collected(metric("vitals.heart_rate", 72.0))) is None
    low = collected(
        metric("vitals.heart_rate", 72.0, 0.3), heart_rate=series(HR_T, bpm=[70, 70, 70, 85, 85, 70])
    )
    assert heart_rate_rise(low) is None
    no_bpm = collected(metric("vitals.heart_rate", 72.0), heart_rate=series(HR_T, other=[1, 1, 1, 1, 1, 1]))
    assert heart_rate_rise(no_bpm) is None
    all_null = collected(metric("vitals.heart_rate", 72.0), heart_rate=series([0.0, 5.0], bpm=[None, None]))
    assert heart_rate_rise(all_null) is None


# ---- 緊張と関連することがある変化 ----

PITCH_T = [float(i) for i in range(0, 12)]


def _pitch(high_from: int, high_to: int) -> list[float]:
    return [200.0 if high_from <= i <= high_to else 100.0 for i in range(12)]


def _tension_input(*, pitch_at: tuple[int, int] = (3, 6), blink: bool = False) -> Collected:
    return collected(
        metric("vitals.heart_rate", 72.0, 0.9),
        metric("voice.pitch_mean", 150.0, 0.7),
        metric("vitals.blink_rate", 15.0, 0.6),
        heart_rate=series(HR_T, bpm=[70, 70, 70, 85, 85, 70]),
        pitch=series(PITCH_T, f0Hz=_pitch(*pitch_at)),
        blink_times=[2.0, 12.0, 13.0, 14.0, 15.0] if blink else [],
        duration_sec=30.0,
    )


def test_tension_signs_fire_when_two_signs_overlap_in_time() -> None:
    # 心拍の上昇は 15〜20 秒。声の高さの上昇を 15〜18 秒に置く。
    c = _tension_input()
    c.pitch = series([float(i) for i in range(12, 24)], f0Hz=_pitch(3, 6))
    finding = tension_signs(c)
    assert finding is not None
    sources = {item.source for item in finding.evidence}
    assert sources == {"vitals.heart_rate", "voice.pitch_mean"}  # 根拠に両方が入る
    assert finding.confidence == 0.7  # 使った指標の信頼度の最小値
    assert "心拍の上昇" in finding.statement
    assert "声の高さの上昇" in finding.statement
    assert "緊張している" not in finding.statement


def test_tension_signs_fire_within_three_seconds_but_not_when_apart() -> None:
    near = _tension_input()
    near.pitch = series(
        [float(i) for i in range(21, 33)], f0Hz=_pitch(0, 3)
    )  # 21〜24 秒: 心拍の 20 秒から 1 秒
    assert tension_signs(near) is not None
    gap = _tension_input()
    gap.pitch = series([float(i) for i in range(0, 12)], f0Hz=_pitch(0, 3))  # 0〜3 秒: 15 秒から 12 秒離れる
    assert tension_signs(gap) is None
    edge = _tension_input()
    edge.pitch = series([float(i) for i in range(23, 35)], f0Hz=_pitch(0, 3))  # 23〜26 秒: ちょうど 3 秒
    assert tension_signs(edge) is not None


def test_tension_signs_needs_two_kinds() -> None:
    only_heart = collected(
        metric("vitals.heart_rate", 72.0), heart_rate=series(HR_T, bpm=[70, 70, 70, 85, 85, 70])
    )
    assert tension_signs(only_heart) is None
    assert tension_signs(Collected()) is None


def test_tension_signs_with_expression_and_blink() -> None:
    c = collected(
        metric("vitals.blink_rate", 6.0, 0.9),
        segments=[segment("expression.episode", 10.0, 20.0, "anger", 0.6)],
        au=series([float(i) for i in range(0, 30)], AU04=[0.0] * 10 + [0.5] * 11 + [0.0] * 9),
        blink_times=[11.0, 12.0, 13.0, 14.0],
        duration_sec=30.0,
    )
    finding = tension_signs(c)
    assert finding is not None
    assert {item.source for item in finding.evidence} == {"expression.episode", "vitals.blink_rate"}
    assert finding.confidence == 0.6


def test_expression_sign_needs_mean_and_confidence() -> None:
    base = dict(au=series([0.0, 1.0, 2.0], AU07=[0.2, 0.2, 0.2]))
    below = collected(segments=[segment("expression.episode", 0.0, 2.0, "anger")], **base)
    assert tension_signs(below) is None
    low_conf = collected(
        segments=[segment("expression.episode", 0.0, 2.0, "anger", 0.3)],
        au=series([0.0, 1.0, 2.0], AU07=[0.9, 0.9, 0.9]),
    )
    assert tension_signs(low_conf) is None
    outside = collected(
        segments=[segment("expression.episode", 5.0, 6.0, "anger")],
        au=series([0.0, 1.0, 2.0], AU07=[0.9, 0.9, 0.9]),
    )
    assert tension_signs(outside) is None
    missing_name = collected(
        segments=[segment("expression.episode", 0.0, 2.0, "anger")],
        au=series([0.0, 1.0, 2.0], AU25=[0.9, 0.9, 0.9]),
    )
    assert tension_signs(missing_name) is None


def test_pitch_sign_needs_semitones_duration_and_voiced_frames() -> None:
    def run(f0: list[float | None], t: list[float]) -> Collected:
        return collected(
            metric("voice.pitch_mean", 150.0, 0.8),
            metric("vitals.heart_rate", 72.0, 0.8),
            heart_rate=series(HR_T, bpm=[70, 70, 70, 85, 85, 70]),
            pitch=series(t, f0Hz=f0),
        )

    t = [15.0, 16.0, 17.0, 18.0, 19.0]
    assert tension_signs(run([100.0, 100.0, 200.0, 200.0, 100.0], t)) is not None
    assert tension_signs(run([100.0, 100.0, 105.0, 105.0, 100.0], t)) is None  # 1 半音未満
    assert tension_signs(run([100.0, 100.0, 200.0, 100.0, 100.0], t)) is None  # 1 点だけ
    assert tension_signs(run([None, 0.0, None, 0.0, None], t)) is None  # 声のある所が無い
    no_f0 = collected(metric("voice.pitch_mean", 150.0), pitch=series([0.0, 1.0], energyDb=[1.0, 1.0]))
    assert tension_signs(no_f0) is None


def test_blink_sign_needs_rate_over_one_and_half_times_mean() -> None:
    def run(times: list[float], mean_rate: float = 6.0) -> Collected:
        return collected(
            metric("vitals.blink_rate", mean_rate, 0.8),
            metric("vitals.heart_rate", 72.0, 0.8),
            heart_rate=series(HR_T, bpm=[70, 70, 70, 85, 85, 70]),
            blink_times=times,
            duration_sec=30.0,
        )

    assert tension_signs(run([15.0, 17.0, 19.0])) is not None  # 10 秒に 3 回 = 18 回/分 >= 9
    assert tension_signs(run([15.0])) is None  # 1 回だけは区間にしない
    assert tension_signs(run([15.0, 17.0], mean_rate=30.0)) is None  # 平均の 1.5 倍に届かない
    assert tension_signs(run([15.0, 17.0], mean_rate=0.0)) is None
    assert tension_signs(run([])) is None


def test_blink_bursts_merge_overlapping_windows() -> None:
    from fd_report.rules import blink_bursts

    c = Collected(blink_times=[5.0, 6.0, 7.0, 8.0, 40.0, 41.0], duration_sec=60.0)
    bursts = blink_bursts(c, 6.0)
    assert [(a, b) for a, b, _ in bursts] == [(5.0, 8.0), (40.0, 41.0)]
    assert blink_bursts(Collected(blink_times=[1.0]), 6.0) == []  # 長さが分からない


# ---- 眠気や疲れ ----


def test_fatigue_signs() -> None:
    perclos = fatigue_signs(collected(metric("vitals.perclos", 0.15, 0.9)))
    assert perclos is not None
    assert "目を閉じている時間の割合が高めです" in perclos.statement
    assert "眠気や疲れと関連することがあります" in perclos.statement
    blink = fatigue_signs(collected(metric("vitals.blink_rate", 30.0, 0.7)))
    assert blink is not None
    assert "瞬目" in blink.statement
    both = fatigue_signs(
        collected(metric("vitals.perclos", 0.2, 0.9), metric("vitals.blink_rate", 35.0, 0.6))
    )
    assert both is not None
    assert len(both.evidence) == 2
    assert both.confidence == 0.6
    assert fatigue_signs(collected(metric("vitals.perclos", 0.14), metric("vitals.blink_rate", 29.9))) is None
    assert fatigue_signs(collected(metric("vitals.perclos", None))) is None
    assert fatigue_signs(collected(metric("vitals.perclos", 0.5, 0.2))) is None
    assert fatigue_signs(Collected()) is None


# ---- 笑顔 ----


def test_positive_expression() -> None:
    happy = [
        segment("expression.episode", 0.0, 4.0, "happy", 0.7),
        segment("expression.episode", 8.0, 10.0, "happy", 0.9),
    ]
    finding = positive_expression(collected(segments=happy, present_sec=30.0))
    assert finding is not None  # 6 / 30 = 20%
    assert finding.confidence == 0.7
    assert len(finding.evidence) == 2
    assert positive_expression(collected(segments=happy, present_sec=31.0)) is None  # 19.4%
    assert positive_expression(collected(segments=happy)) is None  # 顔の検出時間が不明
    assert positive_expression(collected(segments=happy, present_sec=0.0)) is None
    sad = [segment("expression.episode", 0.0, 10.0, "sad", 0.9)]
    assert positive_expression(collected(segments=sad, present_sec=10.0)) is None
    low = [
        segment("expression.episode", 0.0, 10.0, "happy", 0.3),
        segment("expression.episode", 0.0, 10.0, "happy", None),
    ]
    assert positive_expression(collected(segments=low, present_sec=10.0)) is None


# ---- 表情と声の不一致 ----


def test_voice_face_mismatch() -> None:
    face = segment("expression.episode", 0.0, 5.0, "happy", 0.7)
    voice = segment("voice.emotion", 3.0, 8.0, "sad", 0.5)
    finding = voice_face_mismatch(collected(segments=[face, voice]))
    assert finding is not None  # 重なり 2 秒
    assert {item.source for item in finding.evidence} == {"expression.episode", "voice.emotion"}
    assert finding.confidence == 0.5
    short = segment("voice.emotion", 4.5, 8.0, "sad", 0.5)
    assert voice_face_mismatch(collected(segments=[face, short])) is None  # 重なり 0.5 秒
    same_group = segment("voice.emotion", 3.0, 8.0, "happy", 0.5)
    assert voice_face_mismatch(collected(segments=[face, same_group])) is None
    neutral = segment("voice.emotion", 3.0, 8.0, "neutral", 0.5)
    assert voice_face_mismatch(collected(segments=[face, neutral])) is None
    unsure = segment("voice.emotion", 3.0, 8.0, "sad", 0.2)
    assert voice_face_mismatch(collected(segments=[face, unsure])) is None
    no_conf = segment("voice.emotion", 3.0, 8.0, "sad", None)
    assert voice_face_mismatch(collected(segments=[face, no_conf])) is None
    assert voice_face_mismatch(collected(segments=[face])) is None
    reverse = voice_face_mismatch(
        collected(
            segments=[
                segment("expression.episode", 0.0, 5.0, "anger", 0.7),
                segment("voice.emotion", 0.0, 5.0, "happy", 0.7),
            ]
        )
    )
    assert reverse is not None


# ---- 音声と映像のずれ ----


def test_voice_is_used_only_where_the_subject_was_speaking() -> None:
    # 声は音声全体から作られる。画面の外の人の声を、映っている本人の所見の根拠にしない。
    face = segment("expression.episode", 0.0, 5.0, "happy", 0.8)
    voice = segment("voice.emotion", 3.0, 8.0, "sad", 0.5)
    elsewhere = segment("lipsync.speaking", 20.0, 25.0, "speaking", None)
    overlapping = segment("lipsync.speaking", 4.0, 6.0, "speaking", None)
    assert (
        voice_face_mismatch(collected(segments=[face, voice], speaking=False)) is None
    )  # 口の動きの結果なし
    assert voice_face_mismatch(collected(segments=[face, voice, elsewhere], speaking=False)) is None
    assert voice_face_mismatch(collected(segments=[face, voice, overlapping], speaking=False)) is not None

    # 心拍の上昇は 15〜20 秒。声の高さの上昇を 15〜18 秒に置く。
    def tension(*speaking) -> Collected:
        spoken = _tension_input()
        return collected(
            *spoken.metrics.values(),
            segments=list(speaking),
            speaking=False,
            heart_rate=spoken.heart_rate,
            pitch=series([float(i) for i in range(12, 24)], f0Hz=_pitch(3, 6)),
            duration_sec=spoken.duration_sec,
        )

    during = segment("lipsync.speaking", 14.0, 19.0, "speaking", None)
    assert tension_signs(tension(during)) is not None
    assert tension_signs(tension()) is None  # 声の高さは使われず、兆候が1種類になる
    assert tension_signs(tension(elsewhere)) is None


def test_av_offset_note_direction_and_sync_confidence() -> None:
    late = av_offset_note(collected(metric("lipsync.av_offset", 150.0, 0.5)))
    assert late is not None
    assert "音声が遅れている" in late.statement
    early = av_offset_note(collected(metric("lipsync.av_offset", -200.0, 0.9)))
    assert early is not None
    assert "音声が先に聞こえている" in early.statement
    assert "約 200 ms" in early.statement
    assert av_offset_note(collected(metric("lipsync.av_offset", 150.0, 0.45))) is None  # 信頼度 0.5 未満
    unsure = collected(metric("lipsync.av_offset", 150.0, 0.9), metric("lipsync.sync_confidence", 0.3, 0.9))
    assert av_offset_note(unsure) is None
    sure = collected(metric("lipsync.av_offset", 150.0, 0.9), metric("lipsync.sync_confidence", 0.8, 0.9))
    assert av_offset_note(sure) is not None


# ---- 測定できない区間 ----


def test_low_quality_note() -> None:
    finding = low_quality_note(
        Collected(
            unusable_sec=6.0,
            quality_total_sec=20.0,
            unusable_reasons={"too_dark": 4, "no_face": 2, "other": 1},
        )
    )
    assert finding is not None  # ちょうど 30%
    assert "暗い" in finding.statement
    assert finding.evidence[0].source == "prepare.unusable"
    assert low_quality_note(Collected(unusable_sec=5.0, quality_total_sec=20.0)) is None
    assert low_quality_note(Collected()) is None
    assert low_quality_note(Collected(unusable_sec=1.0, quality_total_sec=0.0)) is None
    plain = low_quality_note(Collected(unusable_sec=10.0, quality_total_sec=20.0))
    assert plain is not None
    assert "主な理由" not in plain.statement


def test_evaluate_runs_every_rule_in_order() -> None:
    assert evaluate(Collected()) == []
    c = collected(metric("vitals.heart_rate", 72.0), metric("appearance.dark_circle", 6.0))
    assert [finding.id for finding in evaluate(c)] == ["heart_rate_reference", "dark_circle_note"]
    assert [rule_id for rule_id, _ in RULES] == [
        "heart_rate_reference",
        "heart_rate_rise",
        "tension_signs",
        "fatigue_signs",
        "dark_circle_note",
        "positive_expression",
        "voice_face_mismatch",
        "av_offset_note",
        "low_quality_note",
    ]
    assert _rule("tension_signs") is tension_signs
