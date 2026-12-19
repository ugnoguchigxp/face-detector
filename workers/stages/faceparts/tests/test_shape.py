import pytest

from fd_faceparts.shape import (
    HEART_FOREHEAD_TO_CHEEK,
    HEART_JAW_TO_CHEEK,
    LONG_WIDTH_TO_HEIGHT,
    ROUND_WIDTH_TO_HEIGHT,
    SQUARE_JAW_TO_CHEEK,
    classify_shape,
    margin,
    shape_confidence,
)


@pytest.mark.parametrize(
    ("ratios", "expected"),
    [
        ((0.868, 0.775, 0.819), "oval"),
        ((0.72, 0.78, 0.82), "long"),
        ((0.88, 0.90, 0.88), "square"),
        ((0.86, 0.62, 0.86), "heart"),
        ((0.97, 0.76, 0.85), "round"),
    ],
)
def test_representative_ratios(ratios: tuple[float, float, float], expected: str) -> None:
    assert classify_shape(*ratios) == expected


@pytest.mark.parametrize(
    ("before", "after", "ratios"),
    [
        ("long", "oval", lambda v: (v, 0.78, 0.82)),
        ("oval", "round", lambda v: (v, 0.78, 0.82)),
        ("oval", "square", lambda v: (0.87, v, 0.82)),
        ("heart", "oval", lambda v: (0.87, v, 0.85)),
        ("oval", "heart", lambda v: (0.87, 0.62, v)),
    ],
)
def test_boundaries_flip_exactly_at_the_threshold(before, after, ratios) -> None:
    threshold = {
        ("long", "oval"): LONG_WIDTH_TO_HEIGHT,
        ("oval", "round"): ROUND_WIDTH_TO_HEIGHT,
        ("oval", "square"): SQUARE_JAW_TO_CHEEK,
        ("heart", "oval"): HEART_JAW_TO_CHEEK,
        ("oval", "heart"): HEART_FOREHEAD_TO_CHEEK,
    }[(before, after)]
    below, above = classify_shape(*ratios(threshold - 1e-6)), classify_shape(*ratios(threshold + 1e-6))
    assert {below, above} == {before, after}


def test_confidence_drops_near_a_boundary() -> None:
    far = shape_confidence(0.868, 0.775, 0.60)
    close = shape_confidence(LONG_WIDTH_TO_HEIGHT + 0.001, 0.775, 0.82)
    assert close < far
    assert close >= 0.4
    assert margin(LONG_WIDTH_TO_HEIGHT, 0.775, 0.82) == 0.0
    # 判定に関係しない境界（あごが太いときの額の幅）は、確からしさに影響しない。
    assert margin(0.88, 0.95, 0.80) > 0.05
