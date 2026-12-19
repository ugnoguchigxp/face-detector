"""読唇（実験的）の状態の判定、区間ごとの実行、語誤り率。

どの状態でも、`ok` 以外では文を出さない。モデルの出力以外から文を作らない。
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

import numpy as np
from fd_common.prepare import PrepareData
from fd_common.video import iter_frames

from fd_lipsync.crop import crop_params, frame_indices, normalize_frames, smooth_params, warp_mouth
from fd_lipsync.speaking import SpeakingRegion

MIN_EYE_DISTANCE_PX = 80.0
MAX_FRONTAL_YAW_DEG = 20.0
MIN_FRONTAL_RATIO = 0.7
# 文として採用する最低の信頼度（トークンあたりの確率の幾何平均）。このモデルは、口が写っていない映像からでも
# もっともらしい英文を作る（雑音の画像で 0.17〜0.19 程度）。それを結果として出さないための下限。
# 暫定値。実物の動画で、正しく読めた文と誤った文の信頼度の分布を見て調整する。
MIN_SENTENCE_CONFIDENCE = 0.35
OVERLAP_FOR_ASR = 0.5

VSR_NOTE = (
    "読唇は実験的な機能で、誤りが多く、学習データの言い回しに引きずられてもっともらしい文になりやすい"
    "参考値です。英語のみ対応しています。"
)


class Recognizer(Protocol):
    """正規化済みの口の領域の列（float32、[T, 1, 88, 88]、25fps）から、文と信頼度（無ければ None）を得る。"""

    def recognize(self, frames: np.ndarray) -> tuple[str, float | None]: ...


@dataclass(frozen=True)
class Sentence:
    t0: float
    t1: float
    text: str
    confidence: float | None


@dataclass
class VsrOutcome:
    state: str | None
    notes: list[str] = field(default_factory=list)
    sentences: list[Sentence] = field(default_factory=list)
    wer: float | None = None
    compared_words: int = 0


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.lower())


def word_error_rate(reference: str, hypothesis: str) -> tuple[int, int]:
    """語の編集距離（置換・挿入・削除）と、基準の語数。大文字小文字と記号は無視する。"""
    ref, hyp = _words(reference), _words(hypothesis)
    previous = list(range(len(hyp) + 1))
    for i, ref_word in enumerate(ref, start=1):
        current = [i]
        for j, hyp_word in enumerate(hyp, start=1):
            cost = 0 if ref_word == hyp_word else 1
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost))
        previous = current
    return previous[-1], len(ref)


def asr_text_for(region: tuple[float, float], utterances: Sequence[tuple[float, float, str]]) -> str:
    """区間と同じ時間帯の音声認識の文（区間の半分以上が重なるもの）をつなぐ。"""
    length = max(region[1] - region[0], 1e-9)
    parts = [
        text
        for t0, t1, text in utterances
        if max(0.0, min(region[1], t1) - max(region[0], t0)) / length >= OVERLAP_FOR_ASR
        or max(0.0, min(region[1], t1) - max(region[0], t0)) / max(t1 - t0, 1e-9) >= OVERLAP_FOR_ASR
    ]
    return " ".join(parts)


def corpus_wer(pairs: Sequence[tuple[str, str]]) -> tuple[float | None, int]:
    """(音声認識の文, 読唇の文) の組の全体の語誤り率と、比べた語数。基準の語が無ければ None。"""
    errors = words = 0
    for reference, hypothesis in pairs:
        distance, count = word_error_rate(reference, hypothesis)
        errors += distance
        words += count
    return (errors / words if words else None), words


def frontal_ratio(prep: PrepareData, regions: Sequence[SpeakingRegion]) -> float | None:
    """話している区間のフレームのうち、正面に近い（|yaw| < 20 度）ものの割合。"""
    inside = np.zeros(prep.t.shape, dtype=bool)
    for region in regions:
        inside |= (prep.t >= region.t0) & (prep.t < region.t1)
    if not inside.any():
        return None
    yaw = prep.head_euler[inside, 0]
    frontal = prep.present[inside] & (np.abs(yaw) < MAX_FRONTAL_YAW_DEG)
    return float(frontal.mean())


def eye_distance_px(prep: PrepareData, regions: Sequence[SpeakingRegion]) -> float | None:
    """話している区間に重なる 1 秒区間の両目の間隔（画素）の中央値。"""
    values = [
        segment["eyeDistancePx"]
        for segment in prep.quality["segments"]
        if segment["eyeDistancePx"] is not None
        and any(segment["t0"] < r.t1 and r.t0 < segment["t1"] for r in regions)
    ]
    return float(np.median(values)) if values else None


def read_roi(
    prep: PrepareData, video_path: Path, region: SpeakingRegion, reader: Callable = iter_frames
) -> np.ndarray | None:
    """区間の口の領域の列（[T, 96, 96]、uint8）。顔の点が全く無ければ None。"""
    indices = frame_indices(prep.t, region.t0, region.t1)
    width, height = int(prep.meta["width"]), int(prep.meta["height"])
    params = [crop_params(prep.landmarks[i], width, height) for i in indices]
    valid = [p for p in params if p is not None]
    if not valid:
        return None
    # 欠けたフレームは直前（無ければ最初の有効な）位置で補う。
    filled, last = [], valid[0]
    for p in params:
        last = p or last
        filled.append(last)
    smoothed = smooth_params(filled)
    wanted = {int(i) for i in indices}
    images = {
        frame.index: frame.rgb
        for frame in reader(video_path, int(min(wanted)), int(max(wanted)) + 1)
        if frame.index in wanted
    }
    if not wanted <= images.keys():
        return None
    return np.stack([warp_mouth(images[int(i)], p) for i, p in zip(indices, smoothed, strict=True)])


def judge(
    language: str | None,
    regions: Sequence[SpeakingRegion],
    eye_distance: float | None,
    frontal: float | None,
) -> tuple[str | None, list[str]]:
    """モデルを読み込む前に決まる状態。None は「まだ決まらない（実行してよい）」。"""
    if language != "en":
        shown = language if language else "不明"
        return "unsupported_language", [f"読唇は英語だけに対応しています（言語: {shown}）"]
    if not regions:
        return "no_speaking", ["読唇の対象になる話している区間がありません"]
    if eye_distance is None or eye_distance < MIN_EYE_DISTANCE_PX:
        shown = "不明" if eye_distance is None else f"{eye_distance:.0f} 画素"
        return "low_quality", [
            f"口の領域が小さすぎます（両目の間隔 {shown}、必要 {MIN_EYE_DISTANCE_PX:.0f} 画素以上）"
        ]
    if frontal is None or frontal < MIN_FRONTAL_RATIO:
        shown = "不明" if frontal is None else f"{frontal * 100:.0f}%"
        return "low_quality", [
            f"正面に近い向き（左右 20 度未満）のフレームが少なすぎます（{shown}、必要 70% 以上）"
        ]
    return None, []


def run(
    prep: PrepareData,
    video_path: Path,
    regions: Sequence[SpeakingRegion],
    recognizer: Recognizer,
    asr: Sequence[tuple[float, float, str]],
    progress: Callable[[float, str], None],
    reader: Callable = iter_frames,
) -> VsrOutcome:
    """話している区間ごとに口の領域を作り、モデルで文を得る。"""
    outcome = VsrOutcome("ok", [VSR_NOTE])
    pairs: list[tuple[str, str]] = []
    rejected = 0
    for index, region in enumerate(regions):
        progress(0.7 + 0.28 * index / len(regions), "読唇を実行中")
        frames = read_roi(prep, video_path, region, reader)
        if frames is None:
            outcome.notes.append(f"{region.t0:.1f}〜{region.t1:.1f} 秒は顔の点が得られず読唇できませんでした")
            continue
        text, confidence = recognizer.recognize(normalize_frames(frames))
        text = text.strip()
        if not text:
            continue
        if confidence is None or confidence < MIN_SENTENCE_CONFIDENCE:
            # 信頼できない文は出さない（内容もログに残さない）。
            rejected += 1
            continue
        outcome.sentences.append(Sentence(region.t0, region.t1, text, confidence))
        reference = asr_text_for((region.t0, region.t1), asr)
        if reference:
            pairs.append((reference, text))
    if rejected:
        outcome.notes.append(
            f"{rejected} 個の区間は、読唇の信頼度が低い"
            f"（{MIN_SENTENCE_CONFIDENCE} 未満）ため、文を出していません"
        )
    if not outcome.sentences:
        # 読めた文が1つも無い（顔の点が無い・出力が空・信頼度が低い）。「読めた」という状態にしない。
        outcome.state = "low_quality"
        outcome.notes.append("読唇で文を得られた区間がありませんでした")
    outcome.wer, outcome.compared_words = corpus_wer(pairs)
    return outcome


class ModelUnavailable(Exception):  # noqa: N818  契約・指示書の用語に合わせた名前
    """読唇のモデルを使えない（重みが無い・取得できない・この環境で動かせない）。理由は文面に書く。"""
