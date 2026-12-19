"""`spec.json`（契約 §10）の組み立て。"""

from __future__ import annotations

from typing import Any

import numpy as np

from fd_faceparts.aggregate import build_measure
from fd_faceparts.frames import FrameSelection
from fd_faceparts.measure import DEPTH_MEASURES, FOREHEAD_TO_CHEEK, JAW_TO_CHEEK, unit_of
from fd_faceparts.scale import ScaleEstimate
from fd_faceparts.shape import classify_shape, shape_confidence

COORDINATE_SYSTEM = "origin=pupil_midpoint; +x=subject_left; +y=up; +z=forward; unit=mm"
EYE_HEIGHT_DIFF = "asymmetry.eyeHeightDiff"
EYE_HEIGHT_DIFF_REASON = (
    "両瞳孔を結ぶ線を水平にそろえる座標系の定義上、常に 0 になるため（頭の傾きと区別できません）"
)


def _set(tree: dict[str, Any], dotted: str, value: Any) -> None:
    *parents, last = dotted.split(".")
    for part in parents:
        tree = tree.setdefault(part, {})
    tree[last] = value


def _range(values: np.ndarray) -> list[float]:
    return [round(float(values.min()), 1), round(float(values.max()), 1)]


def base_notes(
    scale: ScaleEstimate, selection: FrameSelection, has_images: bool, has_colors: bool
) -> list[str]:
    notes = [
        "縮尺は虹彩の横の直径を 11.7mm とみなして決めています。この仮定による誤差（約 ±5%）が全寸法に乗ります。",
        "奥行き（z）は単眼の映像から MediaPipe が推定した値に基づきます。鼻の高さとあごの突出は信頼度が低い値です。",
        "face.height は、MediaPipe の額の上端の点（点 10）からあご先までです。生え際までの高さではありません。",
        "平行投影を仮定して計算しています。実際の動画には遠近の歪みがあるため、合成データでの一致は"
        "計算の正しさの確認であり、実物での精度の保証ではありません。",
        "幅・高さ・角度は x と y だけから計算しています。計測は正面かつ無表情のフレームだけで行い、"
        "横向きのフレームは奥行きの確認と参照画像に使います。",
        f"{EYE_HEIGHT_DIFF} は、両瞳孔を水平にそろえる座標系の定義上 0 になります（参考にしないでください）。",
        *scale.notes,
    ]
    if selection.side.size == 0:
        notes.append("横向きのフレームが無いため、奥行きの照合と横向きの参照画像はありません。")
    if not has_images:
        notes.append("動画のフレームを読めなかったため、確認用画像と参照画像を作れませんでした。")
    if not has_colors:
        notes.append("外見の分析結果が無いため、色は測っていません（null）。")
    return notes


def build_spec(
    *,
    values: dict[str, np.ndarray],
    front: np.ndarray,
    side: np.ndarray,
    keypoints: dict[str, list[float]],
    scale: ScaleEstimate,
    euler: np.ndarray,
    colors: dict[str, str | None],
    notes: list[str],
) -> tuple[dict[str, Any], dict[str, str]]:
    """spec.json の内容と、信頼度が 0.5 未満の項目の理由（項目名 → 理由）。

    values はフレームごとの寸法（`measure.frame_values`）、front / side は、その並びでの正面・横向きの行。
    euler は正面のフレームの頭の向き [F, 3]（度）。
    """
    spec: dict[str, Any] = {
        "version": 1,
        "coordinateSystem": COORDINATE_SYSTEM,
        "scale": {
            "method": "iris_diameter",
            "irisDiameterMm": 11.7,
            "mmPerPixel": round(scale.mm_per_pixel, 6),
            "confidence": round(scale.confidence, 2),
        },
        "frames": {
            "used": int(front.shape[0]),
            "yawRangeDeg": _range(euler[:, 0]),
            "pitchRangeDeg": _range(euler[:, 1]),
        },
        "keypoints": keypoints,
    }
    reasons: dict[str, str] = {}
    for name, array in values.items():
        if name.startswith("ratio."):
            continue
        depth = name in DEPTH_MEASURES
        measure, reason = build_measure(
            array[front],
            unit_of(name),
            scale.confidence,
            depth=depth,
            side_values=array[side] if depth else None,
        )
        if name == EYE_HEIGHT_DIFF:
            measure["confidence"], reason = 0.0, EYE_HEIGHT_DIFF_REASON
        if reason is not None:
            reasons[name] = reason
        _set(spec, name, measure)
    ratios = ratios_of(values, front)
    shape = classify_shape(ratios["widthToHeight"], ratios["jawToCheek"], ratios["foreheadToCheek"])
    spec["face"]["shape"] = shape
    spec["colors"] = colors
    spec["notes"] = notes
    return spec, reasons


def ratios_of(values: dict[str, np.ndarray], front: np.ndarray) -> dict[str, float]:
    """顔の形の分類に使う 3 つの比（正面のフレームの中央値）。"""

    def median(name: str) -> float:
        return round(float(np.median(values[name][front])), 4)

    return {
        "widthToHeight": median("face.widthToHeight"),
        "jawToCheek": median(JAW_TO_CHEEK),
        "foreheadToCheek": median(FOREHEAD_TO_CHEEK),
    }


def shape_metric_confidence(ratios: dict[str, float]) -> float:
    return shape_confidence(ratios["widthToHeight"], ratios["jawToCheek"], ratios["foreheadToCheek"])
