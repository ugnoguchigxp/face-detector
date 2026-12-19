"""1 フレームの色の測定。画像は白の補正を済ませた sRGB（uint8）。"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from fd_appearance import dark_circle
from fd_appearance.color import gray_ratio, representative_lab, srgb_to_lab
from fd_appearance.pigment import pigment_indices
from fd_appearance.regions import SIDES, Regions, distance_map, polygon_mask

MIN_IRIS_DIAMETER_PX = 12.0
PUPIL_RATIO = 0.35  # 中心から半径のこの割合以内は瞳孔として除く
REFLECTION_FRACTION = 0.05  # L* が上位 5% は反射として除く
MIN_UNDER_EYE_PIXELS = 30


@dataclass(frozen=True)
class FrameMeasure:
    eye_lab: np.ndarray | None = None
    hair_lab: np.ndarray | None = None
    hair_gray_ratio: float | None = None
    skin_lab: np.ndarray | None = None
    cheek_lab: np.ndarray | None = None
    lip_lab: np.ndarray | None = None
    hemoglobin: float | None = None
    melanin: float | None = None
    # 対象者の左右ごとの（ΔL*, Δa*, Δb*）。測れなかった側は含まない。
    dark: dict[str, tuple[float, float, float]] = field(default_factory=dict)


def iris_pixels(lab: np.ndarray, regions: Regions) -> np.ndarray:
    """両目の虹彩の画素（Lab）。瞳孔、まぶたに隠れた部分、反射を除く。直径 12 画素未満の目は使わない。"""
    height, width = lab.shape[:2]
    collected = []
    for side in SIDES:
        circle = regions.iris[side]
        if circle.r * 2.0 < MIN_IRIS_DIAMETER_PX:
            continue
        distance = distance_map(circle, height, width)
        mask = (distance <= circle.r) & (distance > PUPIL_RATIO * circle.r)
        mask &= polygon_mask(regions.eye[side], height, width)
        pixels = lab[mask]
        if pixels.shape[0] == 0:
            continue
        collected.append(pixels[pixels[:, 0] <= np.quantile(pixels[:, 0], 1.0 - REFLECTION_FRACTION)])
    return np.concatenate(collected) if collected else np.zeros((0, 3))


def _skin_masks(regions: Regions) -> dict[str, np.ndarray]:
    height, width = regions.height, regions.width
    under = {side: polygon_mask(regions.under_eye[side], height, width) for side in SIDES}
    eyes = np.zeros((height, width), dtype=bool)
    for side in SIDES:
        eyes |= polygon_mask(regions.eye[side], height, width)
    masks = {}
    for side in SIDES:
        masks[f"cheek_{side}"] = polygon_mask(regions.cheek[side], height, width) & ~under[side] & ~eyes
        masks[f"under_{side}"] = under[side] & ~eyes
    masks["forehead"] = polygon_mask(regions.forehead, height, width)
    masks["lips"] = polygon_mask(regions.lips_outer, height, width) & ~polygon_mask(
        regions.lips_inner, height, width
    )
    return masks


def measure_frame(rgb: np.ndarray, regions: Regions, hair: np.ndarray | None) -> FrameMeasure:
    lab = srgb_to_lab(rgb)
    masks = _skin_masks(regions)

    eye_lab = representative_lab(iris_pixels(lab, regions))

    hair_lab = hair_gray = None
    if hair is not None:
        hair_pixels = lab[hair]
        hair_lab = representative_lab(hair_pixels)
        hair_gray = gray_ratio(hair_pixels) if hair_lab is not None else None

    cheek_pixels = np.concatenate([lab[masks["cheek_left"]], lab[masks["cheek_right"]]])
    cheek_lab = representative_lab(cheek_pixels)
    skin_lab = representative_lab(np.concatenate([cheek_pixels, lab[masks["forehead"]]]))
    lip_lab = representative_lab(lab[masks["lips"]])

    hemoglobin = melanin = None
    cheek_rgb = np.concatenate([rgb[masks["cheek_left"]], rgb[masks["cheek_right"]]])
    if cheek_rgb.shape[0] >= 20:
        hemoglobin, melanin = pigment_indices(cheek_rgb)

    dark: dict[str, tuple[float, float, float]] = {}
    for side in SIDES:
        under_pixels = lab[masks[f"under_{side}"]]
        if under_pixels.shape[0] < MIN_UNDER_EYE_PIXELS:
            continue
        under = dark_circle.under_eye_lab(under_pixels)
        cheek = representative_lab(lab[masks[f"cheek_{side}"]])
        if under is not None and cheek is not None:
            dark[side] = dark_circle.differences(under, cheek)

    return FrameMeasure(
        eye_lab=eye_lab,
        hair_lab=hair_lab,
        hair_gray_ratio=hair_gray,
        skin_lab=skin_lab,
        cheek_lab=cheek_lab,
        lip_lab=lip_lab,
        hemoglobin=hemoglobin,
        melanin=melanin,
        dark=dark,
    )
