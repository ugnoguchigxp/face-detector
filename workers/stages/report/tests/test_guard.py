"""モデルの出力の検査。"""

from __future__ import annotations

import pytest

from fd_report.guard import (
    FORBIDDEN_WORDS,
    accept_narrative,
    accept_scene,
    check_text,
    forbidden_words_in,
    numbers_in,
    unknown_numbers,
)

FACTS = [
    "心拍の推定値は 72 回/分でした。",
    "目を閉じている時間の割合は 3% でした。",
    "瞬目は 15.8 回/分でした。",
]


def test_selects_whole_facts_in_order() -> None:
    assert accept_narrative("[2,0]", FACTS) == FACTS[2] + FACTS[0]
    assert accept_narrative("[0]", ["病気です。"]) is None


@pytest.mark.parametrize(
    "invalid", ["[]", "[0,0]", "[-1]", "[3]", "[true]", "[1.0]", "[{}]", "0", "[0]説明", "[0,1,2,3,4,5]"]
)
def test_invalid_selection(invalid: str) -> None:
    assert accept_narrative(invalid, FACTS) is None


def test_rejects_swapped_values() -> None:
    facts = ["心拍は72回/分。", "呼吸数は15回/分。"]
    assert accept_narrative("心拍は15回/分。呼吸数は72回/分。", facts) is None


def test_numbers_are_compared_after_full_width_normalization() -> None:
    assert numbers_in("心拍は７２回、割合は３．５％、1,200 件") == {72.0, 3.5, 1200.0}
    assert unknown_numbers("心拍は７２回/分", FACTS) == []
    assert check_text("心拍は 72.0 回/分でした。", FACTS, 400) is None


def test_rejects_number_not_in_facts() -> None:
    assert check_text("心拍は 80 回/分でした。", FACTS, 400) == "unknown_number"
    assert accept_narrative("心拍は８０回/分でした。", FACTS) is None
    assert unknown_numbers("心拍は 80 回、割合は 4%", FACTS) == [4.0, 80.0]


@pytest.mark.parametrize(
    "text",
    [
        "うつ状態のように見えます。",
        "診断はできませんが、心拍は 72 回/分でした。",
        "異常は見られません。",
        "病気の可能性があります。",
        "この方は嘘をついているようです。",
        "障害があるかもしれません。",
        "年齢は若いようです。",
        "人種は不明です。",
        "国籍は分かりません。",
        "男性のように見えます。",
        "女性です。",
        "Asian appearance",
        "緊張しています。",
    ],
)
def test_rejects_forbidden_words(text: str) -> None:
    assert check_text(text, FACTS, 400) == "forbidden_word"
    assert accept_narrative(text, FACTS) is None


def test_forbidden_words_are_found_by_normalized_lowercase_match() -> None:
    assert forbidden_words_in("ＤＩＡＧＮＯＳＥＤ") == ["diagnos"]
    assert forbidden_words_in("心拍は参考値です。") == []
    assert len(set(FORBIDDEN_WORDS)) == len(FORBIDDEN_WORDS)


def test_rejects_too_long_and_empty() -> None:
    assert accept_narrative("[0]", ["あ" * 400]) is not None
    assert check_text("あ" * 401, FACTS, 400) == "too_long"
    assert accept_narrative("[0]", ["あ" * 401]) is None
    assert check_text("  ", FACTS, 400) == "empty"
    assert accept_narrative(None, FACTS) is None


def test_narrative_is_stripped() -> None:
    assert accept_narrative("  [0]\n", FACTS) == FACTS[0]


def test_scene_is_generated_from_observations_only() -> None:
    assert accept_scene({"lighting": "uneven", "camera": "front"}) == {
        "clothing": "顔枠外を除外したため判定できません。",
        "environment": "顔枠外を除外したため判定できません。",
        "lighting": "顔に当たる光に偏りがあります。",
        "camera": "顔が正面を向いています。",
    }
    assert accept_scene({"lighting": "unknown", "camera": "turned"}) == {
        "clothing": "顔枠外を除外したため判定できません。",
        "environment": "顔枠外を除外したため判定できません。",
        "lighting": "顔の画像から判定できません。",
        "camera": "顔が横を向いています。",
    }


@pytest.mark.parametrize(
    "scene",
    [
        {"lighting": "unknown", "camera": "unknown"},
        {"lighting": "even"},
        {"lighting": "even", "camera": "front", "clothing": "シャツ"},
        {"lighting": "駅前の屋外です", "camera": "front"},
        {"lighting": "even", "camera": 3},
        {"lighting": "even", "camera": "正面から約2m"},
    ],
)
def test_unobservable_or_invalid_scenes_are_rejected(scene: dict[str, object]) -> None:
    assert accept_scene(scene) is None
