import itertools

import pytest

from fd_speech.vad import (
    CHUNK_SECONDS,
    Region,
    merge,
    raw_runs,
    shape_regions,
    split_long,
    total_length,
)


def probabilities(total_seconds: float, *spans: tuple[float, float]) -> list[float]:
    """秒で指定した区間だけ 1.0 の確率の列（32ms 刻み）。"""
    count = round(total_seconds / CHUNK_SECONDS)
    return [1.0 if any(a <= index * CHUNK_SECONDS < b for a, b in spans) else 0.0 for index in range(count)]


def test_raw_runs_use_hysteresis() -> None:
    # 0.5 以上で開始、0.35 未満で終了。0.4 のゆらぎでは終わらない。
    runs = raw_runs([0.0, 0.6, 0.4, 0.9, 0.3, 0.0, 0.7])
    assert runs == [
        Region(1 * CHUNK_SECONDS, 4 * CHUNK_SECONDS),
        Region(6 * CHUNK_SECONDS, 7 * CHUNK_SECONDS),
    ]


def test_raw_runs_close_a_run_that_lasts_to_the_end() -> None:
    assert raw_runs([0.0, 0.9, 0.9]) == [Region(CHUNK_SECONDS, 3 * CHUNK_SECONDS)]
    assert raw_runs([]) == []


def test_merge_joins_gaps_shorter_than_limit_only() -> None:
    regions = [Region(0.0, 1.0), Region(1.2, 2.0), Region(2.4, 3.0), Region(2.5, 2.6)]
    # 1.0→1.2 の無音 0.2 は結合、2.0→2.4 の無音 0.4 は 0.3 以上なので結合しない。
    assert merge(regions, 0.3) == [Region(0.0, 2.0), Region(2.4, 3.0)]


def test_shape_regions_merges_short_silence_and_adds_padding() -> None:
    probs = probabilities(10.0, (2.0, 3.0), (3.2, 4.0))
    regions = shape_regions(probs, 10.0)
    assert len(regions) == 1
    assert regions[0].start == pytest.approx(1.8, abs=0.04)
    assert regions[0].end == pytest.approx(4.2, abs=0.04)


def test_shape_regions_keeps_long_silence_separate() -> None:
    probs = probabilities(10.0, (1.0, 2.0), (5.0, 6.0))
    regions = shape_regions(probs, 10.0)
    assert [round(region.start, 1) for region in regions] == [0.8, 4.8]


def test_shape_regions_joins_regions_that_overlap_after_padding() -> None:
    # 無音 約 0.35 秒: 結合はされないが、前後 0.2 秒の余白が接するので1つになる。
    regions = shape_regions(probabilities(10.0, (2.0, 3.0), (3.35, 4.0)), 10.0)
    assert len(regions) == 1


def test_shape_regions_drops_blips_and_clamps_to_duration() -> None:
    assert shape_regions(probabilities(5.0, (1.0, 1.1)), 5.0) == []
    regions = shape_regions(probabilities(5.0, (0.0, 0.5), (4.6, 5.0)), 4.9)
    assert regions[0].start == 0.0
    assert regions[-1].end == 4.9


def test_split_long_cuts_regions_over_thirty_seconds_into_equal_pieces() -> None:
    pieces = split_long([Region(10.0, 80.0), Region(0.0, 30.0)])
    assert [piece.length for piece in pieces[:3]] == pytest.approx([70 / 3] * 3)
    assert pieces[0].start == 10.0
    assert pieces[2].end == 80.0
    assert pieces[3] == Region(0.0, 30.0)
    assert all(piece.length <= 30.0 for piece in pieces)


def test_shape_regions_splits_a_long_utterance() -> None:
    regions = shape_regions(probabilities(70.0, (1.0, 69.0)), 70.0)
    assert len(regions) == 3
    assert total_length(regions) == pytest.approx(68.4, abs=0.1)
    assert all(a.end == b.start for a, b in itertools.pairwise(regions))
