"""場面の記述（scene）と説明文（narrative）。指示文の組み立て、出力の解釈、検査を通した採用までを担当する。

モデル本体は `Vlm`（`vlm_api.py` が実装）。ここは純粋な処理なので、試験では偽物を渡す。
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from fd_report.guard import accept_narrative, accept_scene

MAX_SCENE_FRAMES = 3

SCENE_PROMPT = (
    "画像は顔枠の外を隠しています。顔から確認できるものを選択肢から1つずつ選んでください。\n"
    "lighting は even（全体に光が当たる）、uneven（光に偏り）、unknown（判定不能）。\n"
    "camera は front（正面）、turned（横向き）、blurred（輪郭がぼやける）、unknown（判定不能）。\n"
    '回答は2項目の JSON のみです。例 {"lighting": "even", "camera": "front"}'
)

NARRATIVE_PROMPT = (
    "次の事実の中から重要な文を{count}件選び、読みやすい順に並べてください。\n{facts}\n"
    "使用できる番号は {choices} です。回答は重複のない整数の JSON 配列だけにしてください。"
)


class Vlm(Protocol):
    """画像と文章から文章を作るモデル。`images` が空なら文章だけ。"""

    name: str
    version: str
    license: str
    source: str

    def generate(self, prompt: str, images: Sequence[Path], max_tokens: int) -> str: ...


def select_frames(frames: Sequence[Path], limit: int = MAX_SCENE_FRAMES) -> list[Path]:
    """代表フレームから、時間的に散らして最大 limit 枚を選ぶ。"""
    if len(frames) <= limit:
        return list(frames)
    step = (len(frames) - 1) / (limit - 1)
    return [frames[round(index * step)] for index in range(limit)]


def parse_scene(text: str) -> dict[str, object] | None:
    """JSON オブジェクトを読む。説明付きの自由記述は受け付けない。"""
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", text.strip(), flags=re.DOTALL)
    try:
        value = json.loads(fenced.group(1) if fenced else text)
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def describe_scene(vlm: Vlm, frames: Sequence[Path]) -> dict[str, str] | None:
    """解釈できなければ 1 回だけやり直す。検査に通らなければ None。"""
    chosen = select_frames(frames)
    if not chosen:
        return None
    for _ in range(2):
        scene = parse_scene(vlm.generate(SCENE_PROMPT, chosen, 400))
        if scene is not None:
            return accept_scene(scene)
    return None


def narrate(vlm: Vlm, facts: Sequence[str]) -> str | None:
    """事実の一覧だけを渡す（画像は渡さない）。検査に通らなければ None。"""
    if not facts:
        return None
    prompt = NARRATIVE_PROMPT.format(
        count=min(len(facts), 3),
        choices=list(range(len(facts))),
        facts="\n".join(f"{index}. {fact}" for index, fact in enumerate(facts)),
    )
    return accept_narrative(vlm.generate(prompt, [], 400), facts)
