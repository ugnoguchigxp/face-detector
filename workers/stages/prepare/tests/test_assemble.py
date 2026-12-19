import numpy as np
import pytest
from fd_common.facemesh import BLENDSHAPE_NAMES
from fd_common.synthetic import rotation
from support import box

from fd_prepare.assemble import assemble, pick_shoulders
from fd_prepare.sides import swap_blendshape_sides
from fd_prepare.types import FrameScan, RawFace, Scan

NAMES = tuple(BLENDSHAPE_NAMES)


def make_face(offset: float, level: float, names: tuple[str, ...] = NAMES, yaw: float = 0.0) -> RawFace:
    landmarks = np.zeros((478, 3), dtype=np.float32)
    landmarks[:, 0] = offset + np.linspace(0, 0.2, 478)
    landmarks[:, 1] = np.linspace(0.2, 0.5, 478)
    matrix = np.eye(4, dtype=np.float32)
    matrix[:3, :3] = rotation(yaw, 0, 0)
    return RawFace(landmarks, np.full(52, level, dtype=np.float32), names, matrix)


def frame(faces: list[RawFace], poses: list[np.ndarray] | None = None) -> FrameScan:
    boxes = np.array([[f.landmarks[:, 0].min(), 0.2, f.landmarks[:, 0].max(), 0.5] for f in faces]).reshape(
        -1, 4
    )
    return FrameScan(
        faces, boxes.astype(np.float32), np.full(len(faces), 120.0, dtype=np.float32), poses or []
    )


def shoulders(center: float) -> np.ndarray:
    return np.array([[center + 0.2, 0.9, 0.99], [center - 0.2, 0.9, 0.99]], dtype=np.float32)


def test_other_faces_never_reach_the_arrays() -> None:
    subject, other = 0.111, 0.777
    scan = Scan(
        frames=[
            frame([make_face(0.1, subject), make_face(0.6, other)], [shoulders(0.2), shoulders(0.7)]),
            frame([make_face(0.6, other), make_face(0.1, subject)], [shoulders(0.7), shoulders(0.2)]),
            frame([make_face(0.6, other)]),
            frame([]),
        ],
        t=np.arange(4) / 30.0,
    )
    arrays = assemble(scan, np.array([0, 1, -1, -1]))
    assert arrays["present"].tolist() == [True, True, False, False]
    assert np.allclose(arrays["blendshapes"][:2], subject)
    assert np.isnan(arrays["blendshapes"][2:]).all() and np.isnan(arrays["landmarks"][2:]).all()
    assert np.isnan(arrays["head_matrix"][2:]).all() and np.isnan(arrays["head_euler"][2:]).all()
    assert np.isnan(arrays["box"][2:]).all() and np.isnan(arrays["brightness"][2:]).all()
    assert np.isnan(arrays["shoulders"][2:]).all()
    # 対象者の肩だけが入り、もう1人の肩（中心 0.7）は入らない。
    assert arrays["shoulders"][0, 0].tolist() == pytest.approx([0.4, 0.9, 0.99])
    assert arrays["shoulders"][1, 1].tolist() == pytest.approx([0.0, 0.9, 0.99])
    for name, values in arrays.items():
        if values.dtype.kind == "f":
            finite = values[np.isfinite(values)]
            assert not np.isclose(finite, other).any(), name
    assert arrays["landmarks"][0, 0, 0] == pytest.approx(0.1)
    assert arrays["blendshape_names"].tolist() == list(NAMES)


def test_head_euler_is_computed_from_the_matrix_with_contract_signs() -> None:
    scan = Scan(frames=[frame([make_face(0.1, 0.5, yaw=20.0)])], t=np.zeros(1))
    arrays = assemble(scan, np.array([0]))
    assert arrays["head_euler"][0] == pytest.approx([20.0, 0.0, 0.0], abs=1e-3)
    assert arrays["head_matrix"].dtype == np.float32 and arrays["head_euler"].dtype == np.float32


def test_swapped_blendshape_sides_are_exchanged_before_output(monkeypatch: pytest.MonkeyPatch) -> None:
    face = make_face(0.1, 0.0)
    face.blendshapes[NAMES.index("eyeBlinkLeft")] = 0.9
    scan = Scan(frames=[frame([face])], t=np.zeros(1))
    monkeypatch.setattr("fd_prepare.assemble.blendshapes_swapped", lambda *_args: True)
    arrays = assemble(scan, np.array([0]))
    assert arrays["blendshapes"][0, NAMES.index("eyeBlinkRight")] == pytest.approx(0.9)
    assert arrays["blendshapes"][0, NAMES.index("eyeBlinkLeft")] == 0.0
    expected = swap_blendshape_sides(face.blendshapes[None], NAMES)
    assert np.array_equal(arrays["blendshapes"], expected)


def test_mirrored_shoulders_are_exchanged() -> None:
    mirrored = shoulders(0.2)[::-1].copy()  # 左肩が画像の左
    scan = Scan(frames=[frame([make_face(0.1, 0.5)], [mirrored])] * 3, t=np.arange(3) / 30.0)
    arrays = assemble(scan, np.array([0, 0, 0]))
    assert (arrays["shoulders"][:, 0, 0] > arrays["shoulders"][:, 1, 0]).all()


def test_pose_matching_picks_the_nearest_person_or_none() -> None:
    face_box = box(0.4, 0.2, 0.6, 0.5)
    near, far = shoulders(0.5), shoulders(0.9)
    assert pick_shoulders([far, near], face_box) is near
    assert pick_shoulders([far], face_box) is None
    assert pick_shoulders([], face_box) is None
    broken = near.copy()
    broken[0, 0] = np.nan
    assert pick_shoulders([broken], face_box) is None


def test_unexpected_blendshape_names_are_rejected() -> None:
    odd = tuple(f"x{i}" for i in range(52))
    with pytest.raises(ValueError, match="unexpected blendshape names"):
        assemble(Scan(frames=[frame([make_face(0.1, 0.5, odd)])], t=np.zeros(1)), np.array([0]))
    mixed = Scan(
        frames=[frame([make_face(0.1, 0.5)]), frame([make_face(0.1, 0.5, tuple(reversed(NAMES)))])],
        t=np.arange(2) / 30.0,
    )
    with pytest.raises(ValueError, match="names changed"):
        assemble(mixed, np.array([0, 0]))
    with pytest.raises(ValueError, match="unexpected blendshape names"):
        assemble(Scan(frames=[frame([])], t=np.zeros(1)), np.array([-1]))
