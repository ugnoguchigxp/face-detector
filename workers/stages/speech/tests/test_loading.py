from pathlib import Path

import pytest
from fd_common import StageSkip

from fd_speech import __main__ as speech

URL = "http://127.0.0.1:8080/v1"


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FD_MODEL_API_URL", URL)
    monkeypatch.setenv("FD_ASR_MODEL", "my-whisper")


def test_the_recognizer_comes_from_the_api(configured: None, tmp_path: Path) -> None:
    backends = speech.load_backends(tmp_path)
    assert backends.asr.name == "my-whisper"
    assert callable(backends.vad)


@pytest.mark.parametrize(
    "env",
    [
        {},
        {"FD_MODEL_API_URL": URL},
        {"FD_MODEL_API_URL": "https://api.example.com/v1", "FD_ASR_MODEL": "m"},
    ],
)
def test_without_a_local_api_the_stage_is_unavailable(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, env: dict[str, str]
) -> None:
    for name in ("FD_MODEL_API_URL", "FD_ASR_MODEL"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    with pytest.raises(StageSkip) as skip:
        speech.load_backends(tmp_path)
    assert skip.value.reason == "model_unavailable"


def test_a_vad_that_cannot_be_loaded_is_unavailable(
    configured: None, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import builtins

    real_import = builtins.__import__

    def broken(name: str, *args, **kwargs):  # type: ignore[no-untyped-def]
        if name == "fd_speech.model_vad":
            raise OSError("missing")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", broken)
    with pytest.raises(StageSkip) as skip:
        speech.load_backends(tmp_path)
    assert skip.value.reason == "model_unavailable"
