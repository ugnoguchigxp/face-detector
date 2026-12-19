import hashlib
from pathlib import Path

import pytest

from fd_ethnicity.weights import (
    WEIGHTS_NAME,
    WEIGHTS_SHA256,
    ModelUnavailableError,
    ensure_weights,
    sha256_of,
)

CONTENT = b"weights"
DIGEST = hashlib.sha256(CONTENT).hexdigest()


def fetcher(content: bytes, calls: list[str]):
    def fetch(url: str, destination: Path) -> None:
        calls.append(url)
        destination.write_bytes(content)

    return fetch


def test_downloads_once_and_reuses_a_verified_file(tmp_path: Path) -> None:
    calls: list[str] = []
    path = ensure_weights(tmp_path / "m", fetcher(CONTENT, calls), "u://x", DIGEST)
    assert path == tmp_path / "m" / WEIGHTS_NAME
    assert path.read_bytes() == CONTENT
    assert ensure_weights(tmp_path / "m", fetcher(CONTENT, calls), "u://x", DIGEST) == path
    assert calls == ["u://x"]
    assert [p.name for p in (tmp_path / "m").iterdir()] == [WEIGHTS_NAME]


def test_a_corrupted_existing_file_is_replaced(tmp_path: Path) -> None:
    (tmp_path / WEIGHTS_NAME).write_bytes(b"broken")
    path = ensure_weights(tmp_path, fetcher(CONTENT, []), "u://x", DIGEST)
    assert path.read_bytes() == CONTENT


def test_checksum_mismatch_is_rejected_and_leaves_nothing(tmp_path: Path) -> None:
    with pytest.raises(ModelUnavailableError):
        ensure_weights(tmp_path, fetcher(b"other", []), "u://x", DIGEST)
    assert list(tmp_path.iterdir()) == []


def test_download_failure_is_model_unavailable(tmp_path: Path) -> None:
    def broken(url: str, destination: Path) -> None:
        raise OSError("offline")

    with pytest.raises(ModelUnavailableError):
        ensure_weights(tmp_path, broken, "u://x", DIGEST)
    assert list(tmp_path.iterdir()) == []


def test_default_downloader_reads_a_url(tmp_path: Path) -> None:
    source = tmp_path / "source.bin"
    source.write_bytes(CONTENT)
    path = ensure_weights(tmp_path / "m", url=source.as_uri(), expected_sha256=DIGEST)
    assert path.read_bytes() == CONTENT
    assert sha256_of(path) == DIGEST


def test_pinned_checksum_looks_like_sha256() -> None:
    assert len(WEIGHTS_SHA256) == 64
