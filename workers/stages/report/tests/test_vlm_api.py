from __future__ import annotations

import base64
import json
from pathlib import Path
from urllib.request import Request

import pytest
from fd_common.local_api import ModelApi, ModelApiConfig, ModelApiError, ModelApiUnavailableError

from fd_report import vlm_api
from fd_report.vlm_api import ApiVlm, image_url, load_vlm

URL = "http://127.0.0.1:8080/v1"


class Recorder:
    def __init__(self, answer: object) -> None:
        self.answer = answer
        self.bodies: list[dict] = []
        self.urls: list[str] = []

    def __call__(self, request: Request, timeout: float) -> bytes:
        self.urls.append(request.full_url)
        self.bodies.append(json.loads(request.data))
        return json.dumps(self.answer).encode()


def reply(text: object) -> dict:
    return {"choices": [{"message": {"role": "assistant", "content": text}}]}


def vlm(recorder: Recorder) -> ApiVlm:
    return ApiVlm(ModelApi(ModelApiConfig(URL, None, 5.0), recorder), "my-vlm")


def test_text_only_prompt_is_sent_as_a_string() -> None:
    recorder = Recorder(reply("説明"))
    assert vlm(recorder).generate("指示", [], 400) == "説明"
    assert recorder.urls == [f"{URL}/chat/completions"]
    assert recorder.bodies[0] == {
        "model": "my-vlm",
        "messages": [{"role": "user", "content": "指示"}],
        "max_tokens": 400,
        "temperature": 0.0,
        "stream": False,
    }


def test_images_are_sent_inline_before_the_prompt(tmp_path: Path) -> None:
    image = tmp_path / "kf_00.jpg"
    image.write_bytes(b"\xff\xd8jpeg")
    recorder = Recorder(reply("ok"))
    vlm(recorder).generate("指示", [image], 100)
    content = recorder.bodies[0]["messages"][0]["content"]
    assert content[0] == {
        "type": "image_url",
        "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8jpeg").decode()},
    }
    assert content[1] == {"type": "text", "text": "指示"}


def test_model_metadata() -> None:
    model = vlm(Recorder(reply("")))
    assert (model.name, model.version, model.license, model.source) == (
        "my-vlm",
        "api",
        "unspecified",
        "local-api",
    )


@pytest.mark.parametrize("answer", [{}, {"choices": []}, {"choices": [{"message": None}]}, reply(None)])
def test_answers_without_text_are_errors(answer: dict) -> None:
    with pytest.raises(ModelApiError):
        vlm(Recorder(answer)).generate("指示", [], 10)


@pytest.mark.parametrize(
    ("name", "media"), [("a.PNG", "image/png"), ("a.jpeg", "image/jpeg"), ("a.webp", "image/webp")]
)
def test_image_types(tmp_path: Path, name: str, media: str) -> None:
    path = tmp_path / name
    path.write_bytes(b"x")
    assert image_url(path).startswith(f"data:{media};base64,")


def test_unknown_image_type_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "a.gif"
    path.write_bytes(b"x")
    with pytest.raises(ValueError, match="unsupported"):
        image_url(path)


def test_load_vlm_reads_the_environment(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("FD_MODEL_API_URL", URL)
    monkeypatch.setenv(vlm_api.MODEL_VAR, "my-vlm")
    assert load_vlm(tmp_path).name == "my-vlm"


def test_load_vlm_without_settings_is_unavailable(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.delenv("FD_MODEL_API_URL", raising=False)
    with pytest.raises(ModelApiUnavailableError):
        load_vlm(tmp_path)
    monkeypatch.setenv("FD_MODEL_API_URL", URL)
    monkeypatch.delenv(vlm_api.MODEL_VAR, raising=False)
    with pytest.raises(ModelApiUnavailableError, match="FD_VLM_MODEL"):
        load_vlm(tmp_path)
