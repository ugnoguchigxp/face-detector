"""説明文に使う画像・言語モデルを、Mac のモデルを集めた API（OpenAI 互換の `/chat/completions`）で呼ぶ。

API の場所とモデル名は `fd_common.local_api` の環境変数で渡す（`FD_MODEL_API_URL`、`FD_VLM_MODEL`）。
指示文・出力の検査は describe.py / guard.py。
"""

from __future__ import annotations

import base64
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from fd_common.local_api import (
    MODEL_LICENSE,
    MODEL_SOURCE,
    MODEL_VERSION,
    ModelApi,
    ModelApiError,
    api_config,
    model_name,
)

MODEL_VAR = "FD_VLM_MODEL"
MEDIA_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def image_url(path: Path) -> str:
    media_type = MEDIA_TYPES.get(path.suffix.lower())
    if media_type is None:
        raise ValueError(f"unsupported image type: {path.suffix}")
    return f"data:{media_type};base64,{base64.b64encode(path.read_bytes()).decode()}"


class ApiVlm:
    version = MODEL_VERSION
    license = MODEL_LICENSE
    source = MODEL_SOURCE

    def __init__(self, api: ModelApi, model: str) -> None:
        self.name = model
        self._api = api

    def generate(self, prompt: str, images: Sequence[Path], max_tokens: int) -> str:
        content: str | list[dict[str, Any]] = prompt
        if images:
            content = [
                *({"type": "image_url", "image_url": {"url": image_url(path)}} for path in images),
                {"type": "text", "text": prompt},
            ]
        response = self._api.post_json(
            "/chat/completions",
            {
                "model": self.name,
                "messages": [{"role": "user", "content": content}],
                "max_tokens": max_tokens,
                "temperature": 0.0,
                "stream": False,
            },
        )
        try:
            text = response["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as error:
            raise ModelApiError("model API returned no message") from error
        if not isinstance(text, str):
            raise ModelApiError("model API returned no text")
        return text


def load_vlm(models_dir: Path) -> ApiVlm:
    """`models_dir` は使わない（モデルは API の側にある）。設定がなければ例外で知らせる。"""
    del models_dir
    return ApiVlm(ModelApi(api_config()), model_name(MODEL_VAR))
