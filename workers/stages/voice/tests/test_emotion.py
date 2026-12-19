import numpy as np
import pytest
from helpers import RAW_LABELS, FakeClassifier, one_hot

from fd_voice import emotion
from fd_voice.intervals import Interval


def test_labels_map_by_their_english_part() -> None:
    assert emotion.normalize_label("生气/angry") == "anger"
    assert emotion.normalize_label("厌恶/disgusted") == "disgust"
    assert emotion.normalize_label("恐惧/fearful") == "fear"
    assert emotion.normalize_label("开心/happy") == "happy"
    assert emotion.normalize_label("吃惊/surprised") == "surprise"
    assert emotion.normalize_label("难过/sad") == "sad"
    assert emotion.normalize_label("<unk>") == "unknown"
    assert emotion.normalize_label("Neutral") == "neutral"
    assert emotion.normalize_label("anger") == "anger"
    assert emotion.normalize_label("困惑/confused") == "unknown"
    assert emotion.normalize_label("") == "unknown"


def test_distribution_covers_all_labels_and_sums_to_one() -> None:
    scores = [0.1, 0.0, 0.0, 0.2, 0.5, 0.0, 0.2, 0.0, 0.0]
    distribution = emotion.to_distribution(RAW_LABELS, scores)
    assert distribution is not None
    assert set(distribution) == set(emotion.EMOTIONS)
    assert sum(distribution.values()) == pytest.approx(1.0)
    assert distribution["anger"] == pytest.approx(0.1)


def test_unknown_labels_are_pooled_into_unknown_and_scores_normalized() -> None:
    distribution = emotion.to_distribution(["x/foo", "<unk>", "中立/neutral"], [1.0, 1.0, 2.0])
    assert distribution is not None
    assert distribution["unknown"] == pytest.approx(0.5)
    assert distribution["neutral"] == pytest.approx(0.5)


@pytest.mark.parametrize(
    ("labels", "scores"),
    [(["a"], [1.0, 2.0]), (["happy"], [float("nan")]), (["happy"], [-0.1]), (["happy"], [0.0])],
)
def test_unusable_model_output_is_rejected(labels: list[str], scores: list[float]) -> None:
    assert emotion.to_distribution(labels, scores) is None


def test_long_intervals_are_split_every_ten_seconds() -> None:
    assert emotion.split_long([Interval(0, 25)]) == [Interval(0, 10), Interval(10, 20), Interval(20, 25)]
    assert emotion.split_long([Interval(2, 12)]) == [Interval(2, 12)]


def test_plan_chunks_splits_and_keeps_normal_intervals() -> None:
    chunks = emotion.plan_chunks([Interval(0, 24), Interval(30, 33)])
    assert chunks == [Interval(0, 10), Interval(10, 20), Interval(20, 24), Interval(30, 33)]


def test_short_chunks_are_merged_with_the_nearer_neighbour() -> None:
    assert emotion.plan_chunks([Interval(0, 3), Interval(3.2, 3.7)]) == [Interval(0, 3.7)]
    assert emotion.plan_chunks([Interval(0.0, 0.4), Interval(0.6, 4.0)]) == [Interval(0.0, 4.0)]
    # 前の間が遠く、後ろが近いので後ろと結合する。
    assert emotion.plan_chunks([Interval(0, 3), Interval(5, 5.5), Interval(5.8, 8)]) == [
        Interval(0, 3),
        Interval(5, 8),
    ]
    # 連続する短い区間は順に結合して 1 秒を超える。
    assert emotion.plan_chunks([Interval(0, 0.4), Interval(0.5, 0.9), Interval(1.0, 1.4)]) == [
        Interval(0, 1.4)
    ]


def test_short_chunks_with_no_close_neighbour_are_dropped() -> None:
    assert emotion.plan_chunks([Interval(0, 0.5), Interval(5, 8)]) == [Interval(5, 8)]
    assert emotion.plan_chunks([Interval(0, 0.5)]) == []
    assert emotion.plan_chunks([]) == []


def test_split_remainder_is_merged_back() -> None:
    chunks = emotion.plan_chunks([Interval(0, 10.5)])
    assert chunks == [Interval(0, 10.5)]


def test_classify_chunks_cuts_audio_and_skips_unusable_output() -> None:
    samples = np.zeros(16000 * 8, dtype=np.float32)
    fake = FakeClassifier([one_hot(3), [0.0] * 9, one_hot(6)])
    results = emotion.classify_chunks(samples, [Interval(0, 2), Interval(2, 4), Interval(4, 8)], fake)
    assert fake.lengths == [2.0, 2.0, 4.0]
    assert [r.label for r in results] == ["happy", "sad"]
    assert [r.interval for r in results] == [Interval(0, 2), Interval(4, 8)]
    assert results[0].confidence == 1.0


def test_summary_is_duration_weighted_and_ignores_other_and_unknown() -> None:
    def dist(**values: float) -> dict[str, float]:
        return {name: values.get(name, 0.0) for name in emotion.EMOTIONS}

    results = [
        emotion.ChunkResult(Interval(0, 2), dist(happy=0.9, neutral=0.1)),
        emotion.ChunkResult(Interval(2, 8), dist(neutral=0.5, other=0.5)),
    ]
    overall = emotion.summarize(results)
    assert overall is not None
    assert overall.dominant == "neutral"
    assert overall.probability == pytest.approx((0.1 * 2 + 0.5 * 6) / 8)
    assert overall.distribution["other"] == pytest.approx(0.375)
    assert sum(overall.distribution.values()) == pytest.approx(1.0)
    assert overall.window == Interval(0, 8)
    # other だけが大きくても、dominant には選ばない。
    only_other = emotion.summarize([emotion.ChunkResult(Interval(0, 2), dist(other=1.0))])
    assert only_other is not None and only_other.dominant != "other"
    assert emotion.summarize([]) is None
    assert emotion.ChunkResult(Interval(0, 1), dist(unknown=1.0)).label == "unknown"
