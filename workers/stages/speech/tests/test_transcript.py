import pytest

from fd_speech.transcript import (
    Utterance,
    Word,
    convert_segments,
    count_characters,
    is_fabricated,
    rate_unit,
    speech_rate,
)


def segment(text: str = "hello world", **overrides: object) -> dict:
    base = {
        "text": f" {text}",
        "start": 1.0,
        "end": 2.0,
        "avg_logprob": -0.2,
        "no_speech_prob": 0.01,
        "words": [
            {"word": " hello", "start": 1.2, "end": 1.5, "probability": 0.9},
            {"word": " world", "start": 1.6, "end": 1.9, "probability": 0.7},
        ],
    }
    return {**base, **overrides}


def test_words_in_a_region_starting_at_ten_seconds_are_shifted_to_video_time() -> None:
    utterances, dropped = convert_segments([segment()], offset=10.0, limit=60.0)
    word = utterances[0].words[0]
    assert (word.text, word.t0, word.t1) == ("hello", pytest.approx(11.2), pytest.approx(11.5))
    assert (utterances[0].t0, utterances[0].t1) == (pytest.approx(11.0), pytest.approx(12.0))
    assert utterances[0].text == "hello world"
    assert dropped == 0


def test_utterance_confidence_is_the_mean_word_probability() -> None:
    utterances, _ = convert_segments([segment(), segment(words=[])], offset=0.0, limit=60.0)
    assert utterances[0].confidence == pytest.approx(0.8)
    assert utterances[1].confidence is None


def test_times_are_clamped_to_the_video_and_ordered() -> None:
    raw = segment(
        start=-0.5,
        end=9.0,
        words=[
            {"word": " late", "start": 8.9, "end": 12.0, "probability": 1.4},
            {"word": " flipped", "start": 3.0, "end": 2.0},
            {"word": "  ", "start": 3.0, "end": 3.1, "probability": 0.5},
        ],
    )
    (utterance,), _ = convert_segments([raw], offset=1.0, limit=10.0)
    assert (utterance.t0, utterance.t1) == (0.5, 10.0)
    late, flipped = utterance.words
    assert (late.t0, late.t1, late.probability) == (9.9, 10.0, 1.0)
    assert (flipped.t0, flipped.t1, flipped.probability) == (4.0, 4.0, None)


@pytest.mark.parametrize(
    ("no_speech_prob", "avg_logprob", "fabricated"),
    [
        (0.7, -1.2, True),
        (0.6, -1.2, False),  # 0.6 ちょうどは捨てない（超える場合だけ）
        (0.7, -1.0, False),  # −1.0 ちょうどは捨てない（未満の場合だけ）
        (0.7, -0.5, False),
        (0.1, -2.0, False),
    ],
)
def test_fabricated_sentence_needs_both_conditions(
    no_speech_prob: float, avg_logprob: float, fabricated: bool
) -> None:
    assert is_fabricated({"no_speech_prob": no_speech_prob, "avg_logprob": avg_logprob}) is fabricated
    assert is_fabricated({}) is False


def test_fabricated_sentences_are_dropped_and_counted() -> None:
    raw = [
        segment("ご視聴ありがとうございました", no_speech_prob=0.9, avg_logprob=-1.5),
        segment(),
        segment("  "),
    ]
    utterances, dropped = convert_segments(raw, offset=0.0, limit=60.0)
    assert [u.text for u in utterances] == ["hello world"]
    assert dropped == 1


def make(text: str, words: int) -> Utterance:
    return Utterance(text, 0.0, 1.0, tuple(Word("w", 0.0, 0.1, 0.5) for _ in range(words)))


def test_speech_rate_counts_words_for_english() -> None:
    assert rate_unit("en") == "words_per_min"
    assert speech_rate("en", [make("a b c", 3), make("d e", 2)], 30.0) == pytest.approx(10.0)


def test_speech_rate_counts_characters_for_japanese_and_chinese() -> None:
    assert rate_unit("ja") == rate_unit("zh") == "chars_per_min"
    # 句読点と空白は数えない: 「今日は良い天気です」= 9 文字。
    utterances = [make("今日は、良い 天気です。", 7)]
    assert count_characters("今日は、良い 天気です。") == 9
    assert speech_rate("ja", utterances, 6.0) == pytest.approx(90.0)


def test_speech_rate_is_none_without_speech_time() -> None:
    assert speech_rate("en", [make("a", 1)], 0.0) is None
