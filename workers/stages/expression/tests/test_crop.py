import numpy as np
import pytest
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT

from fd_expression.crop import alignment_matrix, crop_face, face_matrix


def apply(matrix: np.ndarray, point: np.ndarray) -> np.ndarray:
    return matrix[:, :2] @ point + matrix[:, 2]


def test_tilted_eyes_become_horizontal() -> None:
    angle = np.radians(25)
    center = np.array([300.0, 200.0])
    half = 40.0 * np.array([np.cos(angle), np.sin(angle)])  # 右下がりに傾いた両目
    eye_a, eye_b = center - half, center + half
    matrix = alignment_matrix(eye_a, eye_b, center, side=200.0, size=100)
    out_a, out_b = apply(matrix, eye_a), apply(matrix, eye_b)
    assert out_a[1] == pytest.approx(out_b[1])
    assert out_b[0] - out_a[0] == pytest.approx(80.0 * 100 / 200)  # 長さは拡縮だけ
    assert apply(matrix, center) == pytest.approx([50.0, 50.0])  # 中心は切り出しの中心へ


def test_eye_order_does_not_matter() -> None:
    a, b, c = np.array([10.0, 20.0]), np.array([50.0, 30.0]), np.array([30.0, 25.0])
    assert alignment_matrix(a, b, c, 100.0, 50) == pytest.approx(alignment_matrix(b, a, c, 100.0, 50))


def test_degenerate_eyes_fall_back_to_no_rotation() -> None:
    point = np.array([5.0, 5.0])
    matrix = alignment_matrix(point, point, point, 10.0, 20)
    assert matrix[:, :2] == pytest.approx(np.eye(2) * 2.0)


def landmarks_with_eyes(right: tuple[float, float], left: tuple[float, float]) -> np.ndarray:
    points = np.zeros((478, 3), dtype=np.float32)
    points[IRIS_RIGHT["center"], :2] = right
    points[IRIS_LEFT["center"], :2] = left
    return points


def test_face_matrix_uses_the_box_enlarged_to_a_square() -> None:
    landmarks = landmarks_with_eyes((0.4, 0.4), (0.6, 0.4))
    box = np.array([0.3, 0.2, 0.7, 0.8], dtype=np.float32)
    matrix = face_matrix(landmarks, box, width=1000, height=500, size=100)
    # 枠は 400x300 画素。辺は長い方の 1.3 倍 = 520。
    assert matrix[0, 0] == pytest.approx(100 / 520)
    assert apply(matrix, np.array([500.0, 250.0])) == pytest.approx([50.0, 50.0])


def test_empty_box_is_rejected() -> None:
    landmarks = landmarks_with_eyes((0.4, 0.4), (0.6, 0.4))
    with pytest.raises(ValueError, match="box"):
        face_matrix(landmarks, np.array([0.5, 0.5, 0.5, 0.5], dtype=np.float32), 100, 100, 10)


def test_crop_keeps_channels_and_levels_the_eyes() -> None:
    # 傾いた顔: 右目は (0.45, 0.45)、左目は (0.55, 0.50)。目の位置に赤と青の点を置く。
    rgb = np.zeros((200, 200, 3), dtype=np.uint8)
    right_px, left_px = (90, 90), (110, 100)
    rgb[right_px[1] - 2 : right_px[1] + 3, right_px[0] - 2 : right_px[0] + 3] = (255, 0, 0)
    rgb[left_px[1] - 2 : left_px[1] + 3, left_px[0] - 2 : left_px[0] + 3] = (0, 0, 255)
    landmarks = landmarks_with_eyes((0.45, 0.45), (0.55, 0.50))
    box = np.array([0.3, 0.3, 0.7, 0.7], dtype=np.float32)
    out = crop_face(rgb, landmarks, box, 64)
    assert out.shape == (64, 64, 3)
    red = np.argwhere((out[..., 0] > 200) & (out[..., 2] < 50))
    blue = np.argwhere((out[..., 2] > 200) & (out[..., 0] < 50))
    assert red.size and blue.size  # 色の並びが入れ替わっていない
    assert red.mean(axis=0)[0] == pytest.approx(blue.mean(axis=0)[0], abs=1.0)  # 同じ高さ
    assert red.mean(axis=0)[1] < blue.mean(axis=0)[1]
