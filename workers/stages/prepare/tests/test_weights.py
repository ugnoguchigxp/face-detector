from pathlib import Path

import pytest

from fd_prepare.weights import FACE_MODEL, POSE_MODEL, ensure_model


def test_downloads_through_a_temporary_file_once(tmp_path: Path) -> None:
    calls: list[str] = []

    def fetch(url: str, destination: Path) -> None:
        calls.append(url)
        assert destination.name.endswith(".part")
        destination.write_bytes(b"weights")

    path = ensure_model(tmp_path / "models", "m.task", "https://example.invalid/m.task", fetch)
    assert path.read_bytes() == b"weights"
    assert ensure_model(tmp_path / "models", "m.task", "https://example.invalid/m.task", fetch) == path
    assert calls == ["https://example.invalid/m.task"]
    assert [p.name for p in path.parent.iterdir()] == ["m.task"]


def test_an_empty_or_failed_download_leaves_nothing(tmp_path: Path) -> None:
    def empty(_url: str, destination: Path) -> None:
        destination.write_bytes(b"")

    def broken(_url: str, destination: Path) -> None:
        destination.write_bytes(b"half")
        raise OSError("connection reset")

    with pytest.raises(RuntimeError):
        ensure_model(tmp_path, "m.task", "u", empty)
    with pytest.raises(OSError, match="connection reset"):
        ensure_model(tmp_path, "m.task", "u", broken)
    assert list(tmp_path.iterdir()) == []


def test_default_download_reads_a_url(tmp_path: Path) -> None:
    source = tmp_path / "source.bin"
    source.write_bytes(b"x" * 3_000_000)
    path = ensure_model(tmp_path / "models", "m.task", source.as_uri())
    assert path.read_bytes() == source.read_bytes()


def test_model_urls_are_the_mediapipe_float16_files() -> None:
    assert FACE_MODEL[1].endswith("/face_landmarker/float16/1/face_landmarker.task")
    assert POSE_MODEL[1].endswith("/pose_landmarker_lite/float16/1/pose_landmarker_lite.task")
