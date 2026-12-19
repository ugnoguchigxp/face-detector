"""場面の記述と説明文の組み立て（モデルは偽物）。"""

from __future__ import annotations

import json
from pathlib import Path

from conftest import FakeVlm

from fd_report.describe import (
    NARRATIVE_PROMPT,
    SCENE_PROMPT,
    describe_scene,
    narrate,
    parse_scene,
    select_frames,
)

GOOD = {"lighting": "even", "camera": "front"}


def test_select_frames_spreads_at_most_three() -> None:
    frames = [Path(f"kf_{i:02d}.jpg") for i in range(8)]
    assert select_frames(frames) == [frames[0], frames[4], frames[7]]
    assert select_frames(frames[:2]) == frames[:2]
    assert select_frames([]) == []


def test_parse_scene_accepts_json_inside_text_or_fence() -> None:
    assert parse_scene(json.dumps(GOOD, ensure_ascii=False)) == GOOD
    assert parse_scene("```json\n" + json.dumps(GOOD, ensure_ascii=False) + "\n```") == GOOD


def test_parse_scene_rejects_broken_output() -> None:
    assert parse_scene("JSON ではありません") is None
    assert parse_scene("{broken") is None
    assert parse_scene("{ not: json }") is None
    assert parse_scene("[1, 2]") is None
    assert parse_scene("ここは室内です。" + json.dumps(GOOD)) is None


def test_scene_prompt_limits_observations_to_the_face() -> None:
    assert "顔枠の外を隠しています" in SCENE_PROMPT
    assert "unknown" in SCENE_PROMPT
    assert not any(field in SCENE_PROMPT for field in ("服装", "背景", "場所", "距離"))


def test_describe_scene_retries_once_when_not_parsable() -> None:
    vlm = FakeVlm("解釈できない", json.dumps(GOOD, ensure_ascii=False))
    frames = [Path("a.jpg")]
    assert describe_scene(vlm, frames) == {
        "clothing": "顔枠外を除外したため判定できません。",
        "environment": "顔枠外を除外したため判定できません。",
        "lighting": "顔全体に光が当たっています。",
        "camera": "顔が正面を向いています。",
    }
    assert len(vlm.calls) == 2
    assert vlm.calls[0][0] == SCENE_PROMPT
    assert vlm.calls[0][1] == frames


def test_describe_scene_gives_up_after_one_retry() -> None:
    vlm = FakeVlm("だめ")
    assert describe_scene(vlm, [Path("a.jpg")]) is None
    assert len(vlm.calls) == 2


def test_describe_scene_without_frames_does_not_call_model() -> None:
    vlm = FakeVlm("x")
    assert describe_scene(vlm, []) is None
    assert vlm.calls == []


def test_describe_scene_applies_guard_without_retry() -> None:
    vlm = FakeVlm(json.dumps({**GOOD, "clothing": "男性用のシャツ"}, ensure_ascii=False))
    assert describe_scene(vlm, [Path("a.jpg")]) is None
    assert len(vlm.calls) == 1


def test_narrate_passes_only_facts_and_no_image() -> None:
    facts = ["心拍の推定値は 72 回/分でした。"]
    vlm = FakeVlm("[0]")
    assert narrate(vlm, facts) == facts[0]
    prompt, images, _ = vlm.calls[0]
    assert images == []
    assert prompt == NARRATIVE_PROMPT.format(count=1, choices=[0], facts="0. 心拍の推定値は 72 回/分でした。")


def test_narrate_rejects_unchecked_output_and_skips_empty_facts() -> None:
    assert narrate(FakeVlm("心拍は 99 回/分でした。"), ["心拍の推定値は 72 回/分でした。"]) is None
    vlm = FakeVlm("x")
    assert narrate(vlm, []) is None
    assert vlm.calls == []
