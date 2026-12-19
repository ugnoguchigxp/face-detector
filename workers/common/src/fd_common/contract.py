"""TypeScript 側の契約（shared/generated/）を読む。値の正本は TypeScript にある。"""

from __future__ import annotations

import json
import os
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator


def repo_root() -> Path:
    """リポジトリの直下（workers/common/src/fd_common/ から 4 つ上）。"""
    return Path(__file__).resolve().parents[4]


def contract_dir() -> Path:
    override = os.environ.get("FD_CONTRACT_DIR")
    return Path(override) if override else repo_root() / "shared" / "generated"


@cache
def _load(name: str) -> Any:
    return json.loads((contract_dir() / name).read_text(encoding="utf-8"))


def contract() -> dict[str, Any]:
    """段階の定義と登録表（contract.json）。"""
    return _load("contract.json")


@cache
def validator(name: str) -> Draft202012Validator:
    """`stage-result` `manifest` `prepare-meta` `quality` `keyframes` `timeseries` `report` `faceparts`。"""
    return Draft202012Validator(_load(f"{name}.schema.json"))


def validation_errors(name: str, value: Any) -> list[str]:
    """契約に合わない点を「場所: 内容」の形で返す。合っていれば空。"""
    errors = sorted(validator(name).iter_errors(value), key=lambda error: list(error.absolute_path))
    return ["/".join(str(part) for part in error.absolute_path) + ": " + error.message for error in errors]


def stage_definition(stage: str) -> dict[str, Any]:
    definitions = contract()["stageDefinitions"]
    if stage not in definitions:
        raise ValueError(f"unknown stage: {stage}")
    return definitions[stage]
