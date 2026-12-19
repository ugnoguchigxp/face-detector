import numpy as np
import pytest
from fd_common.facemesh import BLENDSHAPE_NAMES

from fd_prepare import sides
from fd_prepare.sides import (
    blendshapes_swapped,
    gaze_correlation,
    mirror_permutation,
    shoulders_swapped,
    swap_blendshape_sides,
)

NAMES = tuple(BLENDSHAPE_NAMES)


def column(name: str) -> int:
    return NAMES.index(name)


def gaze_data(n: int = 100, flip: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """瞳が左右に動く合成データ。Left が対象者の左なら flip=False。"""
    gaze = np.sin(np.linspace(0, 6 * np.pi, n)) * 0.3
    landmarks = np.zeros((n, 478, 3), dtype=np.float32)
    landmarks[:, 33, 0], landmarks[:, 133, 0] = 0.30, 0.40
    landmarks[:, 362, 0], landmarks[:, 263, 0] = 0.60, 0.70
    landmarks[:, 468, 0] = 0.35 + 0.1 * gaze
    landmarks[:, 473, 0] = 0.65 + 0.1 * gaze
    values = np.zeros((n, len(NAMES)), dtype=np.float32)
    toward, away = np.maximum(gaze, 0), np.maximum(-gaze, 0)
    values[:, column("eyeLookOutLeft")] = toward
    values[:, column("eyeLookInRight")] = toward
    values[:, column("eyeLookInLeft")] = away
    values[:, column("eyeLookOutRight")] = away
    if flip:
        values = swap_blendshape_sides(values, NAMES)
    return landmarks, values


def test_mirror_permutation_swaps_only_left_and_right_names() -> None:
    values = np.arange(len(NAMES), dtype=np.float32)[None]
    swapped = swap_blendshape_sides(values, NAMES)[0]
    assert swapped[column("eyeBlinkLeft")] == column("eyeBlinkRight")
    assert swapped[column("eyeBlinkRight")] == column("eyeBlinkLeft")
    assert swapped[column("jawOpen")] == column("jawOpen")
    assert swapped[column("_neutral")] == 0
    assert np.array_equal(swap_blendshape_sides(swap_blendshape_sides(values, NAMES), NAMES), values)
    assert sorted(mirror_permutation(NAMES)) == list(range(len(NAMES)))


def test_gaze_correlation_sign_tells_whether_sides_are_swapped() -> None:
    landmarks, values = gaze_data()
    assert gaze_correlation(landmarks, values, NAMES) == pytest.approx(1.0, abs=0.05)
    assert blendshapes_swapped(landmarks, values, NAMES) is False
    landmarks, values = gaze_data(flip=True)
    assert gaze_correlation(landmarks, values, NAMES) == pytest.approx(-1.0, abs=0.05)
    assert blendshapes_swapped(landmarks, values, NAMES) is True


def test_gaze_without_evidence_falls_back_to_the_default(monkeypatch: pytest.MonkeyPatch) -> None:
    landmarks, values = gaze_data(n=10)  # フレームが少ない
    assert gaze_correlation(landmarks, values, NAMES) is None
    assert blendshapes_swapped(landmarks, values, NAMES) is sides.DEFAULT_BLENDSHAPES_SWAPPED
    still = np.zeros((100, len(NAMES)), dtype=np.float32)  # 動かない
    landmarks, full_values = gaze_data()
    assert gaze_correlation(landmarks, still, NAMES) is None
    nan_landmarks = np.full_like(landmarks, np.nan)
    assert gaze_correlation(nan_landmarks, full_values, NAMES) is None
    # 相関が弱ければ既定に従う。
    rng = np.random.default_rng(0)
    noise = rng.random((200, len(NAMES))).astype(np.float32)
    weak_landmarks, _ = gaze_data(n=200)
    assert abs(gaze_correlation(weak_landmarks, noise, NAMES) or 0) < sides.MIN_GAZE_CORRELATION
    monkeypatch.setattr(sides, "DEFAULT_BLENDSHAPES_SWAPPED", True)
    assert blendshapes_swapped(weak_landmarks, noise, NAMES) is True


def test_shoulders_swapped_when_the_left_shoulder_is_on_the_image_left() -> None:
    normal = np.tile(np.array([[0.7, 0.9, 0.99], [0.3, 0.9, 0.99]], dtype=np.float32), (10, 1, 1))
    assert shoulders_swapped(normal) is False
    assert shoulders_swapped(normal[:, ::-1].copy()) is True
    hidden = normal.copy()
    hidden[:, :, 2] = 0.1
    assert shoulders_swapped(hidden[:, ::-1].copy()) is False  # 見えていなければ判断しない
    assert shoulders_swapped(np.full((3, 2, 3), np.nan, dtype=np.float32)) is False
