"""成果物の画像: 使った領域を重ねた確認用画像と、抽出した色の見本。"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from skimage.segmentation import find_boundaries

from fd_appearance.color import lab_to_hex, lab_to_srgb
from fd_appearance.regions import SIDES, Regions

LEGEND = (
    ("iris", (0, 220, 255)),
    ("cheek", (60, 220, 60)),
    ("forehead", (255, 230, 0)),
    ("under-eye", (255, 0, 220)),
    ("lips", (255, 40, 40)),
    ("hair outline", (255, 140, 0)),
)
_COLORS = dict(LEGEND)
_JPEG_QUALITY = 90


def _font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    return ImageFont.load_default(size=size)


def draw_overlay(rgb: np.ndarray, regions: Regions, hair: np.ndarray | None) -> Image.Image:
    """代表フレームに、使った全領域を色分けして描く。"""
    image = Image.fromarray(rgb).convert("RGB")
    if hair is not None:
        edge = find_boundaries(hair, mode="thick")
        pixels = np.asarray(image).copy()
        pixels[edge] = _COLORS["hair outline"]
        image = Image.fromarray(pixels)
    canvas = ImageDraw.Draw(image)
    width = max(1, round(min(rgb.shape[:2]) / 360))

    def polygon(points: np.ndarray, color: tuple[int, int, int]) -> None:
        corners = [(float(x), float(y)) for x, y in points]
        canvas.line([*corners, corners[0]], fill=color, width=width)

    for side in SIDES:
        circle = regions.iris[side]
        canvas.ellipse(
            (circle.cx - circle.r, circle.cy - circle.r, circle.cx + circle.r, circle.cy + circle.r),
            outline=_COLORS["iris"],
            width=width,
        )
        polygon(regions.cheek[side], _COLORS["cheek"])
        polygon(regions.under_eye[side], _COLORS["under-eye"])
    polygon(regions.forehead, _COLORS["forehead"])
    polygon(regions.lips_outer, _COLORS["lips"])
    polygon(regions.lips_inner, _COLORS["lips"])
    font = _font(max(12, rgb.shape[0] // 40))
    for row, (name, color) in enumerate(LEGEND):
        top = 6 + row * (font.size + 6)
        canvas.rectangle((6, top, 6 + font.size, top + font.size), fill=color)
        canvas.text(
            (12 + font.size, top),
            name,
            fill=(255, 255, 255),
            font=font,
            stroke_width=1,
            stroke_fill=(0, 0, 0),
        )
    return image


def draw_swatches(entries: list[tuple[str, np.ndarray | None]]) -> Image.Image:
    """代表色（Lab）の見本を横に並べる。測れなかった色は灰色の枠にする。"""
    tile_w, tile_h, label_h = 200, 160, 52
    image = Image.new("RGB", (tile_w * len(entries), tile_h + label_h), (245, 245, 245))
    canvas = ImageDraw.Draw(image)
    font = _font(18)
    for column, (name, lab) in enumerate(entries):
        left = column * tile_w
        if lab is None:
            canvas.rectangle((left + 8, 8, left + tile_w - 8, tile_h - 8), outline=(150, 150, 150), width=2)
            text = "n/a"
        else:
            color = tuple(int(v) for v in lab_to_srgb(np.asarray(lab).reshape(1, 1, 3))[0, 0])
            canvas.rectangle((left + 8, 8, left + tile_w - 8, tile_h - 8), fill=color)
            text = lab_to_hex(lab)
        canvas.text((left + 12, tile_h), name, fill=(20, 20, 20), font=font)
        canvas.text((left + 12, tile_h + 24), text, fill=(60, 60, 60), font=font)
    return image


def save_jpeg(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="JPEG", quality=_JPEG_QUALITY)
