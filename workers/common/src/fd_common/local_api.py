"""Mac で動かすモデルを一か所に集めた API（OpenAI 互換）の呼び出し。

モデルはリポジトリに含めず、ダウンロードもしない。利用者が同じ PC の上で API を動かし、場所を環境変数で渡す。
動画・音声・画像を PC の外へ出さないため、宛先は localhost（127.0.0.1、::1）だけを受け付け、
プロキシとリダイレクトは使わない。

| 変数 | 内容 |
| --- | --- |
| `FD_MODEL_API_URL` | API の基点。例 `http://127.0.0.1:8080/v1` |
| `FD_MODEL_API_KEY` | 任意。`Authorization: Bearer` で送る |
| `FD_MODEL_API_TIMEOUT` | 任意。1 回の要求の待ち時間（秒）。既定 300 |
| `FD_VLM_MODEL` / `FD_ASR_MODEL` | API に渡すモデル名（段階 report / speech） |
"""

from __future__ import annotations

import json
import math
import os
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from http.client import HTTPException
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

URL_VAR = "FD_MODEL_API_URL"
KEY_VAR = "FD_MODEL_API_KEY"
TIMEOUT_VAR = "FD_MODEL_API_TIMEOUT"
DEFAULT_TIMEOUT = 300.0
LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

# 結果に記録するモデルの情報（重みは利用者が用意するため、版と条件は分からない）。
MODEL_VERSION = "api"
MODEL_LICENSE = "unspecified"
MODEL_SOURCE = "local-api"


class ModelApiUnavailableError(RuntimeError):
    """API の設定がない、または受け付けない設定。"""


class ModelApiError(RuntimeError):
    """API に届かない、または API が失敗を返した。"""


@dataclass(frozen=True)
class ModelApiConfig:
    base_url: str
    api_key: str | None
    timeout: float


def _env(env: Mapping[str, str] | None) -> Mapping[str, str]:
    return os.environ if env is None else env


def api_config(env: Mapping[str, str] | None = None) -> ModelApiConfig:
    """環境変数から API の設定を読む。localhost の http(s) だけを受け付ける。"""
    values = _env(env)
    raw = values.get(URL_VAR, "").strip()
    if not raw:
        raise ModelApiUnavailableError(f"{URL_VAR} is not set")
    parts = urlsplit(raw)
    if parts.scheme not in {"http", "https"} or parts.hostname not in LOCAL_HOSTS:
        raise ModelApiUnavailableError(f"{URL_VAR} must be an http(s) URL on localhost")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ModelApiUnavailableError(f"{URL_VAR} must not carry credentials, a query or a fragment")
    try:
        parts.port  # noqa: B018  不正なポートはここで ValueError になる
    except ValueError as error:
        raise ModelApiUnavailableError(f"{URL_VAR} has an invalid port") from error
    timeout_raw = values.get(TIMEOUT_VAR, "").strip()
    try:
        timeout = float(timeout_raw) if timeout_raw else DEFAULT_TIMEOUT
    except ValueError as error:
        raise ModelApiUnavailableError(f"{TIMEOUT_VAR} must be a number") from error
    if not (math.isfinite(timeout) and timeout > 0):
        raise ModelApiUnavailableError(f"{TIMEOUT_VAR} must be positive")
    key = values.get(KEY_VAR, "").strip() or None
    return ModelApiConfig(base_url=raw.rstrip("/"), api_key=key, timeout=timeout)


def model_name(variable: str, env: Mapping[str, str] | None = None) -> str:
    """API に渡すモデル名。未設定なら使えない。"""
    name = _env(env).get(variable, "").strip()
    if not name:
        raise ModelApiUnavailableError(f"{variable} is not set")
    return name


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        raise ModelApiError(f"model API redirected ({code})")


Transport = Callable[[Request, float], bytes]


def _send(request: Request, timeout: float) -> bytes:
    opener = build_opener(ProxyHandler({}), _NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.read()
    except HTTPError as error:
        raise ModelApiError(f"model API returned {error.code}") from error
    except (URLError, TimeoutError, OSError, HTTPException, ValueError) as error:
        raise ModelApiError(f"model API is unreachable ({type(error).__name__})") from error


FileField = tuple[str, bytes, str]


def multipart_body(
    fields: Mapping[str, str | Sequence[str]], files: Mapping[str, FileField], boundary: str
) -> bytes:
    """multipart/form-data の本文。値が列のときは同じ名前で繰り返す。"""
    lines: list[bytes] = []
    for name, value in fields.items():
        for item in [value] if isinstance(value, str) else value:
            lines += [
                f"--{boundary}".encode(),
                f'Content-Disposition: form-data; name="{name}"'.encode(),
                b"",
                item.encode(),
            ]
    for name, (filename, content, media_type) in files.items():
        lines += [
            f"--{boundary}".encode(),
            f'Content-Disposition: form-data; name="{name}"; filename="{filename}"'.encode(),
            f"Content-Type: {media_type}".encode(),
            b"",
            content,
        ]
    lines += [f"--{boundary}--".encode(), b""]
    return b"\r\n".join(lines)


class ModelApi:
    def __init__(self, config: ModelApiConfig, transport: Transport = _send) -> None:
        self._config = config
        self._transport = transport

    def _post(self, path: str, body: bytes, content_type: str) -> dict[str, Any]:
        headers = {"Content-Type": content_type, "Accept": "application/json"}
        if self._config.api_key:
            headers["Authorization"] = f"Bearer {self._config.api_key}"
        request = Request(f"{self._config.base_url}{path}", data=body, headers=headers, method="POST")
        raw = self._transport(request, self._config.timeout)
        try:
            parsed = json.loads(raw)
        except ValueError as error:
            raise ModelApiError("model API returned invalid JSON") from error
        if not isinstance(parsed, dict):
            raise ModelApiError("model API returned an unexpected response")
        return parsed

    def post_json(self, path: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        return self._post(path, json.dumps(payload).encode(), "application/json")

    def post_multipart(
        self, path: str, fields: Mapping[str, str | Sequence[str]], files: Mapping[str, FileField]
    ) -> dict[str, Any]:
        boundary = f"fd-{uuid.uuid4().hex}"
        body = multipart_body(fields, files, boundary)
        return self._post(path, body, f"multipart/form-data; boundary={boundary}")
