"""Auto-AVSR の語彙（SentencePiece の単位表）と、トークン番号から文への変換。"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from pathlib import Path

IGNORE_ID = -1


def load_token_list(units_path: Path) -> list[str]:
    """単位表から、番号 → トークンの並びを作る。0 は CTC の空白、末尾は文の終わり。"""
    units = units_path.read_text(encoding="utf-8").splitlines()
    names = [line.split()[0] for line in units if line.strip()]
    return ["<blank>", *names, "<eos>"]


def decode(token_ids: Iterable[int], token_list: Sequence[str]) -> str:
    """トークン番号の列を文にする（SentencePiece の語頭記号を空白に戻す）。"""
    pieces = [token_list[i] for i in token_ids if i != IGNORE_ID]
    text = "".join(pieces).replace("<space>", " ").replace("▁", " ")
    return text.replace("<eos>", "").strip()
