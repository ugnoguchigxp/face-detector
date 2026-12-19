"""切り出し、語彙、重みの取得。"""

from pathlib import Path

import numpy as np
import pytest

from fd_lipsync.crop import (
    CropParams,
    crop_params,
    frame_indices,
    normalize_frames,
    smooth_params,
    warp_mouth,
)
from fd_lipsync.tokens import decode, load_token_list
from fd_lipsync.vsr import ModelUnavailable
from fd_lipsync.weights import WEIGHTS_NAME, download, ensure_weights, md5_of


def face(angle_deg: float = 0.0) -> np.ndarray:
    points = np.full((478, 3), np.nan, dtype=np.float32)
    points[468, :2] = [0.4, 0.4]
    points[473, :2] = [0.6, 0.4]
    points[61, :2] = [0.45, 0.7]
    points[291, :2] = [0.55, 0.7]
    points[0, :2] = [0.5, 0.67]
    points[17, :2] = [0.5, 0.73]
    return points


def test_crop_params_from_landmarks() -> None:
    params = crop_params(face(), 640, 480)
    assert params is not None
    assert params.cx == pytest.approx(0.5 * 640) and params.cy == pytest.approx(0.7 * 480)
    assert params.angle == pytest.approx(0.0)
    assert params.side == pytest.approx(0.1 * 640 / 0.58)
    missing = face()
    missing[61] = np.nan
    assert crop_params(missing, 640, 480) is None
    flat = face()
    flat[291] = flat[61]
    assert crop_params(flat, 640, 480) is None


def test_crop_follows_head_roll() -> None:
    tilted = face()
    tilted[473, :2] = [0.6, 0.5]
    assert crop_params(tilted, 640, 480).angle > 0


def test_warp_mouth_puts_the_mouth_in_the_centre_and_straightens_the_roll() -> None:
    image = np.zeros((200, 200, 3), dtype=np.uint8)
    image[90:110, 40:160] = 255  # 水平な帯
    straight = warp_mouth(image, CropParams(100.0, 100.0, 0.0, 192.0))
    assert straight.shape == (96, 96) and straight.dtype == np.uint8
    assert straight[48, 48] == 255 and straight[5, 48] == 0
    # 帯と同じだけ傾いた切り出しで、帯は水平に戻る。
    angle = np.deg2rad(20)
    rolled = np.zeros((200, 200, 3), dtype=np.uint8)
    yy, xx = np.mgrid[0:200, 0:200]
    along = (xx - 100) * np.sin(angle) * -1 + (yy - 100) * np.cos(angle)
    rolled[np.abs(along) < 8] = 255
    fixed = warp_mouth(rolled, CropParams(100.0, 100.0, angle, 96.0))
    assert fixed[40:56, :].mean(axis=0).min() > 200


def test_smooth_params_and_frame_indices_and_normalise() -> None:
    assert smooth_params([]) == []
    noisy = [CropParams(float(x), 0.0, 0.0, 10.0) for x in (0, 10, 0, 10, 0)]
    assert smooth_params(noisy)[2].cx == pytest.approx(4.0)
    t = np.arange(90) / 30.0
    indices = frame_indices(t, 1.0, 2.0)
    assert len(indices) == 25 and indices[0] == 30 and indices[-1] <= 59
    assert len(frame_indices(t, 1.0, 1.001)) == 1
    frames = np.full((3, 96, 96), 128, dtype=np.uint8)
    out = normalize_frames(frames)
    assert out.shape == (3, 1, 88, 88) and out.dtype == np.float32
    assert out[0, 0, 0, 0] == pytest.approx((128 / 255 - 0.421) / 0.165, abs=1e-5)


def test_tokens(tmp_path: Path) -> None:
    units = tmp_path / "units.txt"
    units.write_text("<unk> 1\n▁THE 2\nCAT 3\n\n", encoding="utf-8")
    tokens = load_token_list(units)
    assert tokens == ["<blank>", "<unk>", "▁THE", "CAT", "<eos>"]
    assert decode([2, 3, 4, -1], tokens) == "THECAT"
    assert decode([2, 2, 3], tokens) == "THE THECAT"


def test_ensure_weights_downloads_and_checks_md5(tmp_path: Path) -> None:
    payload = b"weights"
    calls: list[str] = []

    def fetch(url: str, destination: Path) -> None:
        calls.append(url)
        destination.write_bytes(payload)

    checksum = md5_of_bytes(tmp_path, payload)
    target = ensure_weights(tmp_path, fetch, "http://x", checksum)
    assert target == tmp_path / WEIGHTS_NAME and target.read_bytes() == payload
    assert ensure_weights(tmp_path, fetch, "http://x", checksum) == target and len(calls) == 1


def md5_of_bytes(tmp_path: Path, payload: bytes) -> str:
    probe = tmp_path / "probe"
    probe.write_bytes(payload)
    value = md5_of(probe)
    probe.unlink()
    return value


def test_ensure_weights_failures_are_model_unavailable(tmp_path: Path) -> None:
    def broken(url: str, destination: Path) -> None:
        destination.write_bytes(b"partial")
        raise OSError("offline")

    with pytest.raises(ModelUnavailable):
        ensure_weights(tmp_path, broken, "http://x", "0" * 32)
    assert not list(tmp_path.glob("*.part"))

    def wrong(url: str, destination: Path) -> None:
        destination.write_bytes(b"other")

    with pytest.raises(ModelUnavailable, match="MD5"):
        ensure_weights(tmp_path, wrong, "http://x", "0" * 32)
    assert not list(tmp_path.glob("*"))


def test_download_streams_a_local_file(tmp_path: Path) -> None:
    source = tmp_path / "source.bin"
    source.write_bytes(b"abc" * 10)
    download(source.as_uri(), tmp_path / "copy.bin")
    assert (tmp_path / "copy.bin").read_bytes() == b"abc" * 10
