"""モデルの出力の検査。説明文と場面の記述は、ここを全部通ったものだけを採用する。"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable

NARRATIVE_MAX_CHARS = 400
SCENE_OBSERVATIONS = {
    "lighting": {
        "even": "顔全体に光が当たっています。",
        "uneven": "顔に当たる光に偏りがあります。",
    },
    "camera": {
        "front": "顔が正面を向いています。",
        "turned": "顔が横を向いています。",
        "blurred": "顔の輪郭がぼやけています。",
    },
}
FACE_CROP_ONLY = "顔枠外を除外したため判定できません。"
UNOBSERVED = "顔の画像から判定できません。"

# 診断・病名・断定、および人種・国籍・年齢・性別に関する語。小文字にして部分一致で調べる。
FORBIDDEN_WORDS: tuple[str, ...] = (
    # 診断・病名
    "診断",
    "異常",
    "病気",
    "疾患",
    "疾病",
    "病の",
    "症状",
    "障害",
    "うつ",
    "鬱",
    "認知症",
    "糖尿",
    "高血圧",
    "不整脈",
    "貧血",
    "治療",
    "発作",
    "疑い",
    # 内面・虚偽の断定
    "嘘",
    "偽り",
    "ごまかし",
    "緊張しています",
    "緊張している",
    "不安です",
    "怒っています",
    "怒っている",
    "悲しんでいます",
    "悲しんでいる",
    "興奮しています",
    "興奮している",
    "隠している",
    "隠しています",
    # 人種・国籍・年齢・性別
    "人種",
    "民族",
    "国籍",
    "白人",
    "黒人",
    "黄色人種",
    "アジア系",
    "日本人",
    "外国人",
    "東洋人",
    "西洋人",
    "ヒスパニック",
    "年齢",
    "歳",
    "高齢",
    "若者",
    "老人",
    "子供",
    "性別",
    "男性",
    "女性",
    "男の",
    "女の",
    "ethnic",
    "racial",
    "caucasian",
    "asian",
    "diagnos",
    "disease",
)

_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def normalize(text: str) -> str:
    """全角を半角にそろえ、桁区切りのコンマを除く。"""
    folded = unicodedata.normalize("NFKC", text)
    return re.sub(r"(?<=\d),(?=\d{3})", "", folded)


def numbers_in(text: str) -> set[float]:
    return {float(match) for match in _NUMBER.findall(normalize(text))}


def forbidden_words_in(text: str) -> list[str]:
    folded = unicodedata.normalize("NFKC", text).lower()
    return [word for word in FORBIDDEN_WORDS if word in folded]


def unknown_numbers(text: str, facts: Iterable[str]) -> list[float]:
    """文に現れる数値のうち、事実の一覧に現れないもの。"""
    allowed: set[float] = set()
    for fact in facts:
        allowed |= numbers_in(fact)
    return sorted(numbers_in(text) - allowed)


def check_text(text: str, facts: Iterable[str], max_chars: int) -> str | None:
    """3 つの検査。通らなければ、その理由（ログ用の短い英語）を返す。通れば None。"""
    if not text.strip():
        return "empty"
    if len(text) > max_chars:
        return "too_long"
    if forbidden_words_in(text):
        return "forbidden_word"
    if unknown_numbers(text, facts):
        return "unknown_number"
    return None


def accept_narrative(text: str | None, facts: Iterable[str]) -> str | None:
    if text is None:
        return None
    # 指標と数値・単位を切り離さない。モデルには文の選択と順序だけを任せる。
    try:
        indices = json.loads(text)
    except (ValueError, RecursionError):
        return None
    choices = list(facts)
    if not isinstance(indices, list) or not 1 <= len(indices) <= 5:
        return None
    if any(type(i) is not int or not 0 <= i < len(choices) for i in indices) or len(set(indices)) != len(
        indices
    ):
        return None
    narrative = "".join(choices[i] for i in indices)
    return narrative if check_text(narrative, choices, NARRATIVE_MAX_CHARS) is None else None


def accept_scene(scene: dict[str, object]) -> dict[str, str] | None:
    """顔画像で観察できる選択肢を検証し、v1 の場面に変換する。"""
    if scene.keys() != SCENE_OBSERVATIONS.keys():
        return None
    observations = {}
    for field, options in SCENE_OBSERVATIONS.items():
        selected = scene[field]
        if not isinstance(selected, str):
            return None
        if selected == "unknown":
            continue
        if selected not in options:
            return None
        observations[field] = options[selected]
    if not observations:
        return None
    return {
        "clothing": FACE_CROP_ONLY,
        "environment": FACE_CROP_ONLY,
        "lighting": observations.get("lighting", UNOBSERVED),
        "camera": observations.get("camera", UNOBSERVED),
    }
