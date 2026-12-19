import numpy as np
import pytest
from support import BROWN_EYE, SKIN, cast, frontal_landmarks, paint_face

from fd_appearance import color, dark_circle, white_balance
from fd_appearance.measure import iris_pixels, measure_frame
from fd_appearance.regions import sclera_mask


def lab(rgb: tuple[int, int, int]) -> np.ndarray:
    return color.srgb_to_lab(np.array(rgb, dtype=np.uint8))


def test_iris_cheek_and_under_eye_colors_are_recovered_within_delta_e_3() -> None:
    landmarks, _, scenario = frontal_landmarks()
    under = (170, 125, 110)
    face = paint_face(landmarks, scenario.width, scenario.height, cheek=(205, 152, 128), under_eye=under)
    measured = measure_frame(face.image, face.regions, None)
    assert color.delta_e(measured.eye_lab, lab(BROWN_EYE)) < 3.0
    assert color.delta_e(measured.cheek_lab, lab((205, 152, 128))) < 3.0
    assert color.delta_e(measured.lip_lab, lab((180, 80, 90))) < 3.0
    assert color.delta_e(measured.skin_lab, lab(SKIN)) < 6.0  # 頬と額の混合
    assert set(measured.dark) == {"left", "right"}


def test_pupil_and_highlight_do_not_change_the_iris_color() -> None:
    landmarks, _, scenario = frontal_landmarks()
    plain = paint_face(landmarks, scenario.width, scenario.height, pupil=False, highlight=False)
    busy = paint_face(landmarks, scenario.width, scenario.height, pupil=True, highlight=True)
    a = measure_frame(plain.image, plain.regions, None).eye_lab
    b = measure_frame(busy.image, busy.regions, None).eye_lab
    assert color.delta_e(a, b) < 1.0
    assert color.delta_e(b, lab(BROWN_EYE)) < 3.0


def test_iris_pixels_exclude_pupil_eyelid_and_reflection() -> None:
    landmarks, _, scenario = frontal_landmarks()
    face = paint_face(landmarks, scenario.width, scenario.height)
    pixels = iris_pixels(color.srgb_to_lab(face.image), face.regions)
    assert pixels.shape[0] > 100
    assert pixels[:, 0].min() > 20.0  # 瞳孔（ほぼ黒）を含まない
    assert pixels[:, 0].max() < 80.0  # 反射（白。画素の 5% 未満）を含まない
    assert color.delta_e(np.median(pixels, axis=0), lab(BROWN_EYE)) < 3.0


def test_small_iris_gives_no_eye_color() -> None:
    from fd_common.synthetic import default_scenario

    scenario = default_scenario()
    scenario.px_per_mm = 0.8  # 虹彩の直径 9.4 画素
    landmarks, _, scenario = frontal_landmarks(scenario)
    face = paint_face(landmarks, scenario.width, scenario.height)
    assert face.regions.iris["left"].r * 2 < 12
    assert measure_frame(face.image, face.regions, None).eye_lab is None


@pytest.mark.parametrize(
    ("under", "expected_type", "dark_range"),
    [
        (None, "none", (-0.5, 0.5)),
        ((-15.0, 3.0, 8.0), "pigmented", (14, 16)),  # 暗く、黄〜茶へ（Lab の変化）
        ((-15.0, 4.0, -8.0), "vascular", (14, 16)),  # 暗く、青〜赤紫へ
    ],
)
def test_dark_circle_amount_and_type(under, expected_type, dark_range) -> None:
    landmarks, _, scenario = frontal_landmarks()
    cheek = (200, 150, 125)
    base_l = lab(cheek)
    under_rgb = None
    if under is not None:
        under_rgb = tuple(int(v) for v in color.lab_to_srgb((base_l + under).reshape(1, 1, 3))[0, 0])
    face = paint_face(landmarks, scenario.width, scenario.height, cheek=cheek, under_eye=under_rgb)
    measured = measure_frame(face.image, face.regions, None)
    under_lab = lab(under_rgb or cheek)
    for side in ("left", "right"):
        delta_l, delta_a, delta_b = measured.dark[side]
        assert delta_l == pytest.approx(base_l[0] - under_lab[0], abs=0.6)
        assert delta_a == pytest.approx(under_lab[1] - base_l[1], abs=0.6)
        assert delta_b == pytest.approx(under_lab[2] - base_l[2], abs=0.6)
        assert dark_range[0] <= delta_l <= dark_range[1]
        assert dark_circle.classify(delta_l, delta_b) == expected_type


def test_dark_circle_rule_boundaries() -> None:
    assert dark_circle.classify(2.9, -5.0) == "none"
    assert dark_circle.classify(3.0, 0.1) == "pigmented"
    assert dark_circle.classify(3.0, -0.1) == "vascular"
    assert dark_circle.classify(8.0, 0.0) == "vascular"


def test_under_eye_ignores_lashes_and_frames() -> None:
    landmarks, _, scenario = frontal_landmarks()
    face = paint_face(landmarks, scenario.width, scenario.height, under_eye=(200, 150, 125))
    # 目の下の領域の一部（約 6%）に、まつ毛や眼鏡の縁のような黒い画素を入れても、結果は変わらない。
    mask = np.zeros(face.image.shape[:2], dtype=bool)
    from fd_appearance.regions import polygon_mask

    under = polygon_mask(face.regions.under_eye["left"], scenario.height, scenario.width)
    rows = np.flatnonzero(under.any(axis=1))
    mask[rows[0] : rows[0] + max(1, len(rows) // 16)] = True
    face.image[under & mask] = (10, 10, 10)
    measured = measure_frame(face.image, face.regions, None)
    assert abs(measured.dark["left"][0]) < 1.0
    assert dark_circle.under_eye_lab(np.zeros((0, 3))) is None


def test_white_balance_pulls_a_color_cast_back() -> None:
    landmarks, _, scenario = frontal_landmarks()
    clean = paint_face(landmarks, scenario.width, scenario.height)
    casted = cast(clean.image, (1.25, 1.0, 0.75))
    white = white_balance.estimate_white(casted, sclera_mask(clean.regions))
    assert white is not None
    corrected = white_balance.correct(casted, white)
    before = color.delta_e(lab(SKIN), color.srgb_to_lab(casted[300, 320]))
    after = color.delta_e(lab(SKIN), color.srgb_to_lab(corrected[300, 320]))
    assert before > 8.0
    assert after < 0.7 * before
    # 強さは 0.5 に抑える: 完全に打ち消してはいない。
    assert after > 0.5
    full = white_balance.correct(casted, white, strength=1.0)
    assert color.delta_e(lab(SKIN), color.srgb_to_lab(full[300, 320])) < after


def test_white_balance_keeps_a_neutral_image_and_needs_enough_pixels() -> None:
    landmarks, _, scenario = frontal_landmarks()
    face = paint_face(landmarks, scenario.width, scenario.height)
    white = white_balance.estimate_white(face.image, sclera_mask(face.regions))
    assert white is not None
    assert np.abs(white_balance.gains(white) - 1.0).max() < 0.02
    assert (white_balance.correct(face.image, white).astype(int) - face.image).__abs__().max() <= 3
    assert white_balance.estimate_white(face.image, np.zeros(face.image.shape[:2], dtype=bool)) is None
    black = np.zeros((20, 20, 3), dtype=np.uint8)
    assert white_balance.estimate_white(black, np.ones((20, 20), dtype=bool)) is None
