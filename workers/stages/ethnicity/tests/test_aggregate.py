import numpy as np
import pytest

from fd_ethnicity.aggregate import CAVEAT, CLASS_IDS, CLASS_NAMES, NOTE_INCONCLUSIVE, aggregate, class_id


def frames(top: float, count: int = 5, index: int = 3) -> np.ndarray:
    rest = (1.0 - top) / 6
    row = np.full(7, rest)
    row[index] = top
    return np.tile(row, (count, 1))


def test_class_ids_are_lowercase_with_underscores() -> None:
    assert CLASS_IDS == (
        "white",
        "black",
        "latino_hispanic",
        "east_asian",
        "southeast_asian",
        "indian",
        "middle_eastern",
    )
    assert len(CLASS_NAMES) == 7
    assert class_id("Latino_Hispanic") == "latino_hispanic"


def test_consistent_frames_give_the_top_class_with_high_confidence() -> None:
    estimate = aggregate(frames(0.8))
    assert estimate.value == "east_asian"
    assert estimate.confidence == pytest.approx(0.8)
    assert estimate.probabilities["east_asian"] == 0.8
    assert sum(estimate.probabilities.values()) == pytest.approx(1.0, abs=0.01)
    assert all(len(str(v).split(".")[-1]) <= 3 for v in estimate.probabilities.values())
    assert NOTE_INCONCLUSIVE not in estimate.notes
    assert len(estimate.notes) == 2


def test_top_probability_below_half_gives_null_value() -> None:
    estimate = aggregate(frames(0.45))
    assert estimate.value is None
    assert estimate.confidence is None
    assert estimate.notes[0] == NOTE_INCONCLUSIVE
    assert estimate.probabilities["east_asian"] == 0.45


def test_exactly_half_is_reported() -> None:
    assert aggregate(frames(0.5)).value == "east_asian"


def test_spread_between_frames_lowers_confidence() -> None:
    steady = aggregate(frames(0.8, count=4))
    noisy_rows = np.vstack(
        [frames(0.95, count=1), frames(0.65, count=1), frames(0.95, count=1), frames(0.65, count=1)]
    )
    noisy = aggregate(noisy_rows)
    assert noisy.value == steady.value == "east_asian"
    assert noisy.probabilities["east_asian"] == 0.8
    assert noisy.confidence is not None and steady.confidence is not None
    assert noisy.confidence < steady.confidence
    # 標準偏差: 最大の区分が 0.15、残りの 6 区分が 0.025。その平均 × 2 を引く。
    spread = (0.15 + 6 * 0.025) / 7
    assert noisy.confidence == pytest.approx(0.8 * (1 - 2 * spread), abs=0.001)


def test_caveat_is_fixed_text() -> None:
    assert (
        CAVEAT
        == "見た目だけからの統計的な推定です。本人の出自や自認を示すものではなく、精度には偏りがあります。"
    )


@pytest.mark.parametrize(
    "bad",
    [np.zeros((0, 7)), np.zeros((3, 6)), np.zeros(7), np.full((2, 7), np.nan)],
)
def test_malformed_probabilities_are_rejected(bad: np.ndarray) -> None:
    with pytest.raises(ValueError):
        aggregate(bad)
