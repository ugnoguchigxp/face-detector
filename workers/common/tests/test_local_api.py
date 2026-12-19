from __future__ import annotations

import json
from email.message import Message
from http.client import IncompleteRead, InvalidURL
from io import BytesIO
from urllib.error import HTTPError, URLError
from urllib.request import Request

import pytest

from fd_common import local_api
from fd_common.local_api import (
    ModelApi,
    ModelApiConfig,
    ModelApiError,
    ModelApiUnavailableError,
    api_config,
    model_name,
    multipart_body,
)

URL = "http://127.0.0.1:8080/v1"


@pytest.mark.parametrize(
    "url", [URL, f"{URL}/", "http://localhost:1234", "https://[::1]:8443/v1", "http://127.0.0.1"]
)
def test_accepts_localhost(url: str) -> None:
    config = api_config({local_api.URL_VAR: url})
    assert config.base_url == url.rstrip("/")
    assert config.api_key is None
    assert config.timeout == local_api.DEFAULT_TIMEOUT


def test_reads_key_and_timeout() -> None:
    config = api_config(
        {local_api.URL_VAR: URL, local_api.KEY_VAR: " secret ", local_api.TIMEOUT_VAR: "12.5"}
    )
    assert (config.api_key, config.timeout) == ("secret", 12.5)


def test_reads_the_process_environment_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(local_api.URL_VAR, URL)
    monkeypatch.delenv(local_api.KEY_VAR, raising=False)
    monkeypatch.delenv(local_api.TIMEOUT_VAR, raising=False)
    assert api_config().base_url == URL


@pytest.mark.parametrize(
    ("env", "message"),
    [
        ({}, "not set"),
        ({local_api.URL_VAR: "  "}, "not set"),
        ({local_api.URL_VAR: "http://192.168.0.10:8080/v1"}, "localhost"),
        ({local_api.URL_VAR: "https://api.example.com/v1"}, "localhost"),
        ({local_api.URL_VAR: "http://127.0.0.1.example.com/v1"}, "localhost"),
        ({local_api.URL_VAR: "ftp://127.0.0.1/v1"}, "localhost"),
        ({local_api.URL_VAR: "127.0.0.1:8080"}, "localhost"),
        ({local_api.URL_VAR: "http://user:pw@127.0.0.1/v1"}, "credentials"),
        ({local_api.URL_VAR: f"{URL}?a=1"}, "query"),
        ({local_api.URL_VAR: URL, local_api.TIMEOUT_VAR: "soon"}, "number"),
        ({local_api.URL_VAR: URL, local_api.TIMEOUT_VAR: "0"}, "positive"),
        ({local_api.URL_VAR: URL, local_api.TIMEOUT_VAR: "nan"}, "positive"),
        ({local_api.URL_VAR: URL, local_api.TIMEOUT_VAR: "inf"}, "positive"),
        ({local_api.URL_VAR: "http://127.0.0.1:abc/v1"}, "port"),
        ({local_api.URL_VAR: "http://127.0.0.1:99999/v1"}, "port"),
    ],
)
def test_rejects_unusable_settings(env: dict[str, str], message: str) -> None:
    with pytest.raises(ModelApiUnavailableError, match=message):
        api_config(env)


def test_model_name() -> None:
    assert model_name("FD_VLM_MODEL", {"FD_VLM_MODEL": " my-model "}) == "my-model"
    with pytest.raises(ModelApiUnavailableError, match="FD_VLM_MODEL"):
        model_name("FD_VLM_MODEL", {})


def test_multipart_body_repeats_list_fields_and_holds_files() -> None:
    body = multipart_body({"a": "1", "b": ["x", "y"]}, {"file": ("s.wav", b"RIFF", "audio/wav")}, "B")
    assert body == (
        b'--B\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n'
        b'--B\r\nContent-Disposition: form-data; name="b"\r\n\r\nx\r\n'
        b'--B\r\nContent-Disposition: form-data; name="b"\r\n\r\ny\r\n'
        b'--B\r\nContent-Disposition: form-data; name="file"; filename="s.wav"\r\n'
        b"Content-Type: audio/wav\r\n\r\nRIFF\r\n--B--\r\n"
    )


class Recorder:
    def __init__(self, response: bytes = b'{"ok": true}') -> None:
        self.response = response
        self.requests: list[tuple[Request, float]] = []

    def __call__(self, request: Request, timeout: float) -> bytes:
        self.requests.append((request, timeout))
        return self.response


def test_post_json_sends_key_and_parses_the_answer() -> None:
    recorder = Recorder()
    api = ModelApi(ModelApiConfig(URL, "k", 9.0), recorder)
    assert api.post_json("/chat/completions", {"model": "m"}) == {"ok": True}
    request, timeout = recorder.requests[0]
    assert request.full_url == f"{URL}/chat/completions"
    assert request.get_method() == "POST"
    assert request.get_header("Authorization") == "Bearer k"
    assert request.get_header("Content-type") == "application/json"
    assert json.loads(request.data) == {"model": "m"}
    assert timeout == 9.0


def test_post_multipart_without_key() -> None:
    recorder = Recorder()
    api = ModelApi(ModelApiConfig(URL, None, 1.0), recorder)
    api.post_multipart("/audio/transcriptions", {"model": "m"}, {"file": ("a.wav", b"x", "audio/wav")})
    request, _ = recorder.requests[0]
    assert request.get_header("Authorization") is None
    content_type = request.get_header("Content-type")
    assert content_type.startswith("multipart/form-data; boundary=fd-")
    boundary = content_type.split("boundary=")[1]
    assert request.data.startswith(f"--{boundary}\r\n".encode())


@pytest.mark.parametrize("response", [b"not json", b"[1, 2]"])
def test_unexpected_answers_are_errors(response: bytes) -> None:
    api = ModelApi(ModelApiConfig(URL, None, 1.0), Recorder(response))
    with pytest.raises(ModelApiError):
        api.post_json("/x", {})


class FakeOpener:
    def __init__(self, error: Exception | None = None, body: bytes = b"{}") -> None:
        self.error = error
        self.body = body

    def open(self, request: Request, timeout: float) -> BytesIO:
        if self.error:
            raise self.error
        return BytesIO(self.body)


def test_send_reads_the_body(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(local_api, "build_opener", lambda *handlers: FakeOpener(body=b'{"a": 1}'))
    assert local_api._send(Request(URL), 1.0) == b'{"a": 1}'


@pytest.mark.parametrize(
    ("error", "message"),
    [
        (HTTPError(URL, 503, "busy", Message(), None), "returned 503"),
        (URLError("refused"), "unreachable"),
        (TimeoutError(), "unreachable"),
        (IncompleteRead(b""), "unreachable"),
        (InvalidURL("bad"), "unreachable"),
    ],
)
def test_send_reports_failures(monkeypatch: pytest.MonkeyPatch, error: Exception, message: str) -> None:
    monkeypatch.setattr(local_api, "build_opener", lambda *handlers: FakeOpener(error))
    with pytest.raises(ModelApiError, match=message):
        local_api._send(Request(URL), 1.0)


def test_send_uses_no_proxy_and_refuses_redirects(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[object] = []

    def opener(*handlers: object) -> FakeOpener:
        seen.extend(handlers)
        return FakeOpener()

    monkeypatch.setattr(local_api, "build_opener", opener)
    local_api._send(Request(URL), 1.0)
    proxy = next(h for h in seen if isinstance(h, local_api.ProxyHandler))
    assert proxy.proxies == {}
    redirect = next(h for h in seen if isinstance(h, local_api._NoRedirect))
    with pytest.raises(ModelApiError, match="redirected"):
        redirect.redirect_request(Request(URL), None, 302, "Found", Message(), "https://example.com/")
