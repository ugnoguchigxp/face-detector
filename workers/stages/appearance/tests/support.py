"""試験の補助: 顔の点の位置に合わせて、既知の色の領域を描いた合成画像。"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from fd_common.synthetic import Scenario, build_facetrack, default_scenario
from fd_common.video import Frame

from fd_appearance.regions import SIDES, Circle, Regions, build_regions, circle_mask, polygon_mask
from fd_appearance.white_balance import linear_to_srgb, srgb_to_linear

Color = tuple[int, int, int]

SKIN: Color = (200, 150, 125)
BROWN_EYE: Color = (110, 72, 42)
WHITE: Color = (238, 238, 238)
LIPS: Color = (180, 80, 90)
HAIR: Color = (40, 30, 25)


@dataclass
class Face:
    regions: Regions
    image: np.ndarray


def frontal_landmarks(scenario: Scenario | None = None) -> tuple[np.ndarray, np.ndarray, Scenario]:
    """正面を向いた 1 フレームの顔の点（[478, 3]）と枠（0〜1）。"""
    scenario = scenario or default_scenario()
    arrays = build_facetrack(scenario)
    return arrays["landmarks"][0], arrays["box"][0], scenario


def paint_face(
    landmarks: np.ndarray,
    width: int,
    height: int,
    *,
    skin: Color = SKIN,
    cheek: Color | None = None,
    forehead: Color | None = None,
    under_eye: Color | dict[str, Color] | None = None,
    iris: Color = BROWN_EYE,
    sclera: Color = WHITE,
    lips: Color = LIPS,
    pupil: bool = True,
    highlight: bool = True,
    hair: tuple[Color, tuple[int, int, int, int]] | None = None,
) -> Face:
    """肌色の背景に、各領域を既知の色で描く（描く順序は、重なったとき実際の顔に近い向き）。"""
    regions = build_regions(landmarks, width, height)
    under = under_eye if isinstance(under_eye, dict) else dict.fromkeys(SIDES, under_eye)
    image = np.zeros((height, width, 3), dtype=np.uint8)
    image[:] = skin
    if hair is not None:
        color, (x0, y0, x1, y1) = hair
        image[y0:y1, x0:x1] = color
    image[polygon_mask(regions.forehead, height, width)] = forehead or skin
    for side in SIDES:
        image[polygon_mask(regions.cheek[side], height, width)] = cheek or skin
        if under.get(side) is not None:
            image[polygon_mask(regions.under_eye[side], height, width)] = under[side]
        eye = polygon_mask(regions.eye[side], height, width)
        image[eye] = sclera
        circle = regions.iris[side]
        image[eye & circle_mask(circle, height, width)] = iris
        if pupil:
            image[eye & circle_mask(Circle(circle.cx, circle.cy, circle.r * 0.3), height, width)] = (5, 5, 5)
        if highlight:
            spot = Circle(circle.cx - circle.r * 0.4, circle.cy - circle.r * 0.4, circle.r * 0.12)
            image[eye & circle_mask(spot, height, width)] = (255, 255, 255)
    outer = polygon_mask(regions.lips_outer, height, width)
    inner = polygon_mask(regions.lips_inner, height, width)
    image[outer & ~inner] = lips
    image[inner] = (60, 20, 25)
    return Face(regions, image)


def cast(image: np.ndarray, gains: tuple[float, float, float]) -> np.ndarray:
    """線形 RGB の各チャンネルに倍率をかけて、照明の色かぶりを作る。"""
    return linear_to_srgb(srgb_to_linear(image) * np.array(gains))


def frame_source(image: np.ndarray, fps: float = 30.0):
    """どのフレームも同じ画像を返す `iter_frames` の代わり。"""

    def frames(_path: object, start: int = 0, stop: int | None = None, step: int = 1) -> Iterator[Frame]:
        last = 10_000 if stop is None else stop
        for index in range(start, last, step):
            yield Frame(index=index, t=index / fps, rgb=image)

    return frames


def band_segmenter(box: np.ndarray, rows: tuple[float, float]):
    """顔の枠の上に、髪の確率 1 の帯（rows は枠の高さに対する上端・下端の位置）を返す偽の分割器。"""
    x0, y0, x1, y1 = (float(value) for value in box)
    top = y0 + rows[0] * (y1 - y0)
    bottom = y0 + rows[1] * (y1 - y0)

    def segmenter(rgb256: np.ndarray) -> np.ndarray:
        probability = np.zeros((256, 256), dtype=np.float32)
        probability[int(top * 256) : int(np.ceil(bottom * 256)), int(x0 * 256) : int(np.ceil(x1 * 256))] = 1.0
        return probability

    return segmenter


def band_pixels(
    box: np.ndarray, rows: tuple[float, float], width: int, height: int
) -> tuple[int, int, int, int]:
    x0, y0, x1, y1 = (float(value) for value in box)
    top = y0 + rows[0] * (y1 - y0)
    bottom = y0 + rows[1] * (y1 - y0)
    return int(x0 * width), int(top * height), int(np.ceil(x1 * width)), int(np.ceil(bottom * height))


def opener(segmenter):
    @contextmanager
    def open_segmenter(_models_dir: Path):
        yield segmenter

    return open_segmenter
