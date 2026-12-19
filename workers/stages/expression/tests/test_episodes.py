import numpy as np
import pytest
from conftest import one_hot

from fd_expression.episodes import au_means, find_episodes, is_speaking, top_aus
from fd_expression.labels import LABELS, reorder
from fd_expression.selection import smooth
from fd_expression.summary import summarize


def script_grid() -> np.ndarray:
    """0〜3 秒 neutral、3〜6 秒 happy 0.8、6〜6.5 秒 surprise 0.9、6.5〜9 秒 neutral（5Hz）。"""
    rows = []
    for k in range(45):
        t = k * 0.2
        if 3.0 <= t < 6.0:
            rows.append(one_hot("happy", 0.8))
        elif 6.0 <= t < 6.5:
            rows.append(one_hot("surprise", 0.9))
        else:
            rows.append(one_hot("neutral", 0.95))
    return np.array(rows)


def test_happy_episode_is_found_and_short_surprise_is_not() -> None:
    episodes = find_episodes(script_grid())
    assert [(e.label, e.t0, round(e.t1, 3)) for e in episodes] == [("happy", pytest.approx(3.0), 6.0)]
    assert episodes[0].mean_probability == pytest.approx(0.8)


def test_smoothed_sequence_gives_the_same_picture() -> None:
    episodes = find_episodes(smooth(script_grid()))
    assert [e.label for e in episodes] == ["happy"]  # neutral の区間も surprise の区間も無い
    assert 2.0 <= episodes[0].t1 - episodes[0].t0 <= 3.0


def test_neutral_never_makes_an_episode() -> None:
    assert find_episodes(np.array([one_hot("neutral", 0.99)] * 20)) == []


def test_low_probability_and_gaps_break_a_run() -> None:
    rows = [one_hot("sad", 0.45)] * 10  # 0.5 未満
    assert find_episodes(np.array(rows)) == []
    rows = [one_hot("sad", 0.7)] * 4 + [np.full(8, np.nan)] + [one_hot("sad", 0.7)] * 4
    assert find_episodes(np.array(rows)) == []  # 欠測をまたいで 1 秒にならない
    rows = [one_hot("sad", 0.7)] * 5 + [one_hot("anger", 0.7)] * 5
    assert [e.label for e in find_episodes(np.array(rows))] == ["sad", "anger"]


def test_reorder_follows_the_model_labels() -> None:
    model_labels = ["Anger", "Contempt", "Disgust", "Fear", "Happiness", "Neutral", "Sadness", "Surprise"]
    values = np.arange(8, dtype=float)[None, :]
    out = reorder(values, model_labels)
    assert out[0, LABELS.index("happy")] == 4.0
    assert out[0, LABELS.index("neutral")] == 5.0
    assert out[0, LABELS.index("anger")] == 0.0
    with pytest.raises(ValueError, match="unknown"):
        reorder(values, [*model_labels[:-1], "Boredom"])
    with pytest.raises(ValueError, match="cover"):
        reorder(values, [*model_labels[:-1], "Neutral"])


def test_smooth_is_a_moving_average_that_keeps_missing_values_missing() -> None:
    values = np.array([0.0, 0.0, 1.0, 0.0, 0.0, np.nan, 1.0, 1.0, 1.0])
    out = smooth(values)
    assert out[2] == pytest.approx(0.2)
    assert np.isnan(out[5])
    assert out[7] == pytest.approx(1.0)  # 欠測は平均に含めない
    assert smooth(np.ones((6, 2))).shape == (6, 2)


def test_au_means_top_and_speaking() -> None:
    t = np.arange(60) / 30.0
    steady = np.full(60, 0.6)
    aus = {
        "AU12": steady,
        "AU06": np.full(60, 0.4),
        "AU01": np.full(60, 0.1),
        "AU04": np.full(60, 0.2),
        "AU25": np.full(60, 0.1),
        "AU26": np.full(60, np.nan),
    }
    means = au_means(t, aus, 0.0, 1.0)
    assert "AU26" not in means
    assert top_aus(means) == [
        {"au": "AU12", "mean": 0.6},
        {"au": "AU06", "mean": 0.4},
        {"au": "AU04", "mean": 0.2},
    ]
    assert not is_speaking(t, aus, 0.0, 2.0)
    aus["AU26"] = 0.5 + 0.4 * np.sin(np.arange(60))
    assert is_speaking(t, aus, 0.0, 2.0)
    aus["AU26"] = np.full(60, np.nan)
    aus["AU25"] = np.where(np.arange(60) % 2 == 0, 0.0, 0.8)
    assert is_speaking(t, aus, 0.0, 2.0)
    assert not is_speaking(t, aus, 0.0, 1 / 30)  # 値が 1 つでは判定しない


def test_summarize_counts_time_share_including_neutral() -> None:
    grid = script_grid()[:40]
    valence = np.where(np.arange(40) < 20, 0.2, 0.6)
    arousal = np.full(40, -0.1)
    result = summarize(grid, valence, arousal, expected=50)
    assert result.dominant == "neutral"
    assert result.distribution["happy"] == pytest.approx(15 / 40)
    assert result.distribution["neutral"] == pytest.approx(22 / 40)
    assert sum(result.distribution.values()) == pytest.approx(1.0)
    assert result.valence == pytest.approx(0.4)
    assert result.arousal == pytest.approx(-0.1)
    assert result.analyzed_ratio == pytest.approx(0.8)
    assert (result.t0, result.t1) == (0.0, pytest.approx(8.0))


def test_summarize_rejects_empty_input() -> None:
    with pytest.raises(ValueError, match="no analyzed"):
        summarize(np.full((3, 8), np.nan), np.zeros(3), np.zeros(3), 3)
