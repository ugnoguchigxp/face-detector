import hashlib
from pathlib import Path

import pytest

from fd_expression.weights import MODEL_NAME, ModelUnavailableError, ensure_weights, library_version

PAYLOAD = b"onnx-bytes"
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()


def writer(payload: bytes):
    calls: list[str] = []

    def fetch(url: str, destination: Path) -> None:
        calls.append(url)
        destination.write_bytes(payload)

    return fetch, calls


def test_downloads_once_and_reuses_the_file(tmp_path: Path) -> None:
    fetch, calls = writer(PAYLOAD)
    path = ensure_weights(tmp_path / "models", fetch=fetch, sha256=DIGEST)
    assert path == tmp_path / "models" / f"{MODEL_NAME}.onnx"
    assert path.read_bytes() == PAYLOAD
    assert ensure_weights(tmp_path / "models", fetch=fetch, sha256=DIGEST) == path
    assert len(calls) == 1
    assert not list((tmp_path / "models").glob("*.part"))


def test_wrong_hash_is_rejected_and_nothing_is_kept(tmp_path: Path) -> None:
    fetch, _ = writer(b"tampered")
    with pytest.raises(ModelUnavailableError, match="ハッシュ"):
        ensure_weights(tmp_path, fetch=fetch, sha256=DIGEST)
    assert list(tmp_path.iterdir()) == []


def test_network_failure_becomes_model_unavailable(tmp_path: Path) -> None:
    def fetch(url: str, destination: Path) -> None:
        raise OSError("offline")

    with pytest.raises(ModelUnavailableError, match="OSError"):
        ensure_weights(tmp_path, fetch=fetch, sha256=DIGEST)


def test_library_version_is_reported() -> None:
    assert library_version().startswith("hsemotion-onnx ")
