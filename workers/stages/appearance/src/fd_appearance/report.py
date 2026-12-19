"""フレームごとの測定 → 中央値 → 指標（契約 §6）と成果物。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from fd_common import StageContext

from fd_appearance import dark_circle, images
from fd_appearance.aggregate import confidence, median_lab, median_scalar
from fd_appearance.color import classify_eye, classify_hair, ita_degrees, lab_to_hex, monk_scale
from fd_appearance.measure import FrameMeasure
from fd_appearance.regions import SIDES, Regions

LIGHTING_NOTE = "照明の影響を受けます。同じ環境で撮った動画どうしの比較に使ってください"
APPEARANCE_NOTE = "参考値です。化粧、ひげ、眼鏡、影の影響は除けません。"
PIGMENT_NOTE = "ヘモグロビン指標・メラニン指標は絶対値に意味がなく、同じ人の比較用です。"
UNCALIBRATED_NOTE = "色見本を写していないため、色の校正はしていません。"
WHITE_APPLIED_NOTE = "白目を基準に、強さ 0.5 で色かぶりを補正しています。"
WHITE_PARTIAL_NOTE = "白目の画素が足りないフレームは、色かぶりを補正していません。"
WHITE_MISSING_NOTE = "白目の画素が足りず、色かぶりの補正をしていません。"
EYE_NULL_NOTE = "虹彩が小さい（直径 12 画素未満）、またはまぶたに隠れているため、目の色を測れませんでした。"
HAIR_NULL_NOTE = (
    "髪の領域が小さい（顔の枠の 5% 未満）ため、髪の色を測れませんでした（帽子、坊主頭、画面外など）。"
)
HAIR_MODEL_NOTE = "髪の分割モデルを入手できなかったため、髪の色は測っていません。"
PIXELS_NULL_NOTE = "領域の画素が足りず、測れませんでした。"

# ばらつき（四分位範囲）がこの値のとき、信頼度が 0 になる。
SCALE_LAB = 10.0
SCALE_HAIR = 15.0
SCALE_DARK = 5.0


@dataclass
class Overlay:
    """確認用画像に使う代表フレーム。"""

    rgb: np.ndarray
    regions: Regions
    hair: np.ndarray | None


def _lab_list(lab: np.ndarray) -> list[float]:
    return [round(float(value), 2) for value in lab]


def _rounded(value: float | None, digits: int) -> float | None:
    return None if value is None else round(value, digits)


def common_notes(unbalanced: int, total: int) -> list[str]:
    if unbalanced == total:
        white = [WHITE_MISSING_NOTE]
    elif unbalanced:
        white = [WHITE_APPLIED_NOTE, WHITE_PARTIAL_NOTE]
    else:
        white = [WHITE_APPLIED_NOTE]
    return [APPEARANCE_NOTE, LIGHTING_NOTE, *white]


class _Emitter:
    def __init__(self, ctx: StageContext, total: int, window: tuple[float, float], notes: list[str]) -> None:
        self.ctx, self.total, self.window, self.notes = ctx, total, window, notes

    def __call__(
        self,
        key: str,
        value: float | str | None,
        unit: str,
        method: str,
        *,
        count: int,
        spread: float = 0.0,
        scale: float = SCALE_LAB,
        extra_notes: tuple[str, ...] = (),
        detail: dict[str, Any] | None = None,
    ) -> None:
        self.ctx.metric(
            key,
            value,
            unit=unit,
            confidence=None if value is None else confidence(spread, scale, count),
            window=self.window,
            method=method,
            usable_ratio=round(count / self.total, 3),
            notes=[*self.notes, *extra_notes],
            detail=detail if value is not None else {},
        )


def write_metrics(
    ctx: StageContext,
    measures: list[tuple[float, FrameMeasure]],
    unbalanced: int,
    hair_unavailable: bool,
) -> dict[str, np.ndarray | None]:
    """指標を登録し、見本に使う代表色（目・髪・肌・唇）を返す。"""
    total = len(measures)
    times = [t for t, _ in measures]
    rows = [m for _, m in measures]
    emit = _Emitter(ctx, total, (min(times), max(times)), common_notes(unbalanced, total))

    eye, spread, count = median_lab([m.eye_lab for m in rows], total)
    if eye is None:
        emit(
            "appearance.eye_color",
            None,
            "category",
            "iris-kmeans-lab",
            count=count,
            extra_notes=(EYE_NULL_NOTE,),
        )
    else:
        emit(
            "appearance.eye_color",
            classify_eye(eye),
            "category",
            "iris-kmeans-lab",
            count=count,
            spread=spread,
            detail={"hex": lab_to_hex(eye), "lab": _lab_list(eye)},
        )

    hair, spread, count = median_lab([m.hair_lab for m in rows], total)
    if hair is None:
        reason = HAIR_MODEL_NOTE if hair_unavailable else HAIR_NULL_NOTE
        emit(
            "appearance.hair_color",
            None,
            "category",
            "hair-segmenter-kmeans-lab",
            count=count,
            extra_notes=(reason,),
        )
    else:
        ratio = median_scalar([m.hair_gray_ratio for m in rows], total)[0]
        emit(
            "appearance.hair_color",
            classify_hair(hair),
            "category",
            "hair-segmenter-kmeans-lab",
            count=count,
            spread=spread,
            scale=SCALE_HAIR,
            detail={"hex": lab_to_hex(hair), "lab": _lab_list(hair), "grayRatio": round(ratio or 0.0, 3)},
        )

    skin, spread, count = median_lab([m.skin_lab for m in rows], total)
    if skin is None:
        emit(
            "appearance.skin_tone",
            None,
            "monk_scale",
            "ita-monk",
            count=count,
            extra_notes=(PIXELS_NULL_NOTE,),
        )
    else:
        emit(
            "appearance.skin_tone",
            monk_scale(skin),
            "monk_scale",
            "ita-monk",
            count=count,
            spread=spread,
            detail={"hex": lab_to_hex(skin), "lab": _lab_list(skin), "itaDeg": round(ita_degrees(skin), 2)},
        )

    _write_dark_circle(emit, rows, total)

    cheek, spread, count = median_lab([m.cheek_lab for m in rows], total)
    lip = median_lab([m.lip_lab for m in rows], total)[0]
    if cheek is None:
        emit(
            "appearance.complexion_redness",
            None,
            "lab_a",
            "cheek-lab",
            count=count,
            extra_notes=(UNCALIBRATED_NOTE, PIXELS_NULL_NOTE),
        )
    else:
        hemoglobin = median_scalar([m.hemoglobin for m in rows], total)[0]
        melanin = median_scalar([m.melanin for m in rows], total)[0]
        emit(
            "appearance.complexion_redness",
            round(float(cheek[1]), 3),
            "lab_a",
            "cheek-lab",
            count=count,
            spread=spread,
            extra_notes=(UNCALIBRATED_NOTE, PIGMENT_NOTE),
            detail={
                "cheekLab": _lab_list(cheek),
                "lipLab": None if lip is None else _lab_list(lip),
                "hemoglobinIndex": _rounded(hemoglobin, 4),
                "melaninIndex": _rounded(melanin, 4),
                "calibrated": False,
            },
        )
    return {"eye": eye, "hair": hair, "skin": skin, "lips": lip}


def _write_dark_circle(emit: _Emitter, rows: list[FrameMeasure], total: int) -> None:
    per_frame = [
        tuple(float(np.mean([m.dark[side][i] for side in m.dark])) for i in range(3)) if m.dark else None
        for m in rows
    ]
    delta_l, spread, count = median_scalar([d[0] if d else None for d in per_frame], total)
    if delta_l is None:
        emit(
            "appearance.dark_circle",
            None,
            "delta_l",
            "under-eye-vs-cheek",
            count=count,
            extra_notes=(PIXELS_NULL_NOTE,),
        )
        return
    delta_a = median_scalar([d[1] if d else None for d in per_frame], total)[0] or 0.0
    delta_b = median_scalar([d[2] if d else None for d in per_frame], total)[0] or 0.0
    sides = {
        side: median_scalar([m.dark[side][0] if side in m.dark else None for m in rows], total)[0]
        for side in SIDES
    }
    emit(
        "appearance.dark_circle",
        round(delta_l, 3),
        "delta_l",
        "under-eye-vs-cheek",
        count=count,
        spread=spread,
        scale=SCALE_DARK,
        detail={
            "deltaA": round(delta_a, 3),
            "deltaB": round(delta_b, 3),
            "type": dark_circle.classify(delta_l, delta_b),
            "left": _rounded(sides["left"], 3),
            "right": _rounded(sides["right"], 3),
        },
    )


def write_images(ctx: StageContext, overlay: Overlay, colors: dict[str, np.ndarray | None]) -> None:
    roi = images.draw_overlay(overlay.rgb, overlay.regions, overlay.hair)
    images.save_jpeg(roi, ctx.stage_dir / "debug" / "roi.jpg")
    ctx.artifact(
        "image",
        "appearance.roi_overlay",
        "debug/roi.jpg",
        "image/jpeg",
        "使った領域（虹彩・頬・額・目の下・唇・髪の輪郭）を色分けして重ねた確認用の画像",
    )
    swatches = images.draw_swatches([(name, colors[name]) for name in ("eye", "hair", "skin", "lips")])
    images.save_jpeg(swatches, ctx.stage_dir / "swatches.jpg")
    ctx.artifact(
        "image", "appearance.swatches", "swatches.jpg", "image/jpeg", "抽出した代表色（目・髪・肌・唇）の見本"
    )
