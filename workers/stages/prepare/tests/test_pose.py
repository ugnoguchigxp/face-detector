import numpy as np
import pytest
from fd_common.synthetic import rotation

from fd_prepare.pose import euler_from_matrices, normalize_matrices


def matrix(yaw: float, pitch: float, roll: float, scale: float = 1.0) -> np.ndarray:
    m = np.eye(4)
    m[:3, :3] = rotation(yaw, pitch, roll) * scale
    m[:3, 3] = [1.0, -2.0, -500.0]
    return m


@pytest.mark.parametrize(
    ("angles", "expected"),
    [
        ((20, 0, 0), (20, 0, 0)),
        ((0, 15, 0), (0, 15, 0)),
        ((0, 0, 10), (0, 0, 10)),
        ((-20, -15, -10), (-20, -15, -10)),
        ((25, -10, 8), (25, -10, 8)),
    ],
)
def test_known_rotations_use_the_contract_signs(angles: tuple, expected: tuple) -> None:
    result = euler_from_matrices(matrix(*angles)[None])
    assert result[0] == pytest.approx(expected, abs=1e-3)


def test_signs_follow_the_contract_meaning() -> None:
    # 顔の正面（+z）が画面の右（+x）を向けば yaw は正、上（+y）を向けば pitch は正。
    assert matrix(20, 0, 0)[0, 2] > 0 and euler_from_matrices(matrix(20, 0, 0)[None])[0, 0] > 0
    assert matrix(0, 15, 0)[1, 2] > 0 and euler_from_matrices(matrix(0, 15, 0)[None])[0, 1] > 0
    # 頭の上（+y）が画面の右（+x）へ倒れる = 時計回り = roll が正。
    assert matrix(0, 0, 10)[0, 1] > 0 and euler_from_matrices(matrix(0, 0, 10)[None])[0, 2] > 0


def test_scale_and_nan_rows() -> None:
    batch = np.stack([matrix(20, 15, 10, scale=1.7), np.full((4, 4), np.nan)])
    result = euler_from_matrices(batch)
    assert result[0] == pytest.approx((20, 15, 10), abs=1e-3)
    assert np.isnan(result[1]).all()
    assert result.dtype == np.float32 and result.shape == (2, 3)


def test_normalize_matrices_moves_a_translation_in_the_last_row() -> None:
    m = matrix(10, 5, 2)
    assert np.array_equal(normalize_matrices(m), m)
    assert np.array_equal(normalize_matrices(m.T), m)
    batch = np.stack([m, m.T, np.full((4, 4), np.nan)])
    fixed = normalize_matrices(batch)
    assert np.array_equal(fixed[0], m) and np.array_equal(fixed[1], m)
    assert np.isnan(fixed[2]).all()
