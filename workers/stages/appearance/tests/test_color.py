import math

import numpy as np
import pytest

from fd_appearance import color


def test_srgb_to_lab_known_values() -> None:
    white = color.srgb_to_lab(np.array([255, 255, 255], dtype=np.uint8))
    black = color.srgb_to_lab(np.array([0, 0, 0], dtype=np.uint8))
    red = color.srgb_to_lab(np.array([255, 0, 0], dtype=np.uint8))
    gray = color.srgb_to_lab(np.array([119, 119, 119], dtype=np.uint8))
    assert white == pytest.approx([100.0, 0.0, 0.0], abs=0.05)
    assert black == pytest.approx([0.0, 0.0, 0.0], abs=0.05)
    assert red == pytest.approx([53.24, 80.09, 67.20], abs=0.1)
    # sRGB のガンマを解いている（119/255 を線形とみなすと L* は約 74 になってしまう）。
    assert gray[0] == pytest.approx(50.0, abs=0.5)


def test_uint8_and_unit_float_agree() -> None:
    pixel = np.array([200, 150, 125], dtype=np.uint8)
    assert color.srgb_to_lab(pixel) == pytest.approx(color.srgb_to_lab(pixel / 255.0))


def test_lab_round_trip_and_hex() -> None:
    for rgb in ([200, 150, 125], [10, 200, 30], [0, 0, 0], [255, 255, 255]):
        lab = color.srgb_to_lab(np.array(rgb, dtype=np.uint8))
        assert color.lab_to_srgb(lab.reshape(1, 1, 3))[0, 0].tolist() == rgb
    assert color.lab_to_hex(color.srgb_to_lab(np.array([200, 150, 125], dtype=np.uint8))) == "#C8967D"
    assert color.delta_e(color.hex_to_lab("#C8967D"), color.srgb_to_lab(np.array([200, 150, 125]))) < 0.5


def test_ita_degrees() -> None:
    assert color.ita_degrees(np.array([50.0, 0.0, 10.0])) == pytest.approx(0.0)
    assert color.ita_degrees(np.array([60.0, 0.0, 10.0])) == pytest.approx(45.0)
    assert color.ita_degrees(np.array([40.0, 0.0, 10.0])) == pytest.approx(-45.0)
    assert color.ita_degrees(np.array([66.0, 15.0, 19.0])) == pytest.approx(math.degrees(math.atan2(16, 19)))


@pytest.mark.parametrize("number", range(1, 11))
def test_each_monk_swatch_is_classified_as_itself(number: int) -> None:
    assert color.monk_scale(color.hex_to_lab(color.MONK_HEX[number - 1])) == number


def test_monk_scale_is_monotonic_in_lightness() -> None:
    numbers = [color.monk_scale(np.array([lightness, 4.0, 10.0])) for lightness in (93, 70, 55, 40, 25, 12)]
    assert numbers == sorted(numbers)
    assert numbers[0] <= 2
    assert numbers[-1] >= 9


@pytest.mark.parametrize(
    ("rgb", "expected"),
    [
        ((20, 12, 8), "brown_dark"),
        ((60, 40, 25), "brown_dark"),
        ((140, 95, 60), "brown"),
        ((120, 105, 50), "hazel"),
        ((80, 120, 70), "green"),
        ((70, 110, 170), "blue"),
        ((120, 125, 128), "gray"),
    ],
)
def test_eye_classification(rgb: tuple[int, int, int], expected: str) -> None:
    assert color.classify_eye(color.srgb_to_lab(np.array(rgb, dtype=np.uint8))) == expected


@pytest.mark.parametrize(
    ("rgb", "expected"),
    [
        ((15, 12, 10), "black"),
        ((85, 62, 48), "brown_dark"),
        ((140, 100, 70), "brown"),
        ((200, 160, 90), "blond"),
        ((150, 60, 30), "red"),
        ((200, 200, 200), "gray_white"),
        ((120, 120, 120), "gray_white"),
        ((55, 55, 55), "brown_dark"),
    ],
)
def test_hair_classification(rgb: tuple[int, int, int], expected: str) -> None:
    assert color.classify_hair(color.srgb_to_lab(np.array(rgb, dtype=np.uint8))) == expected


def test_gray_ratio_counts_bright_low_chroma_pixels() -> None:
    pixels = np.array([[80.0, 1.0, 1.0], [70.0, 3.0, 2.0], [30.0, 0.0, 0.0], [70.0, 20.0, 30.0]])
    assert color.gray_ratio(pixels) == pytest.approx(0.5)


def test_representative_lab_takes_the_larger_cluster() -> None:
    rng = np.random.default_rng(1)
    major = np.array([40.0, 10.0, 15.0]) + rng.normal(0, 0.3, (300, 3))
    minor = np.array([90.0, 0.0, 0.0]) + rng.normal(0, 0.3, (60, 3))
    result = color.representative_lab(np.concatenate([minor, major]))
    assert result is not None
    assert color.delta_e(result, [40.0, 10.0, 15.0]) < 1.0


def test_representative_lab_edge_cases() -> None:
    assert color.representative_lab(np.zeros((5, 3))) is None
    flat = np.tile([50.0, 5.0, 5.0], (100, 1))
    assert color.representative_lab(flat) == pytest.approx([50.0, 5.0, 5.0])
    many = np.random.default_rng(0).normal([50, 5, 5], 0.2, (color.MAX_SAMPLES * 2, 3))
    result = color.representative_lab(many)
    assert result is not None
    assert color.delta_e(result, [50, 5, 5]) < 1.0
