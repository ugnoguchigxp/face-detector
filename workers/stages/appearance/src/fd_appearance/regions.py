"""顔の点（MediaPipe の 478 点）→ 各領域の多角形・円（画素座標）。

左右は対象者自身の左右。画面の右側が対象者の左（契約 §5）。点の番号は MediaPipe の定義。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from fd_common.facemesh import IRIS_LEFT, IRIS_RIGHT
from PIL import Image, ImageDraw

SIDES = ("left", "right")

# 目の輪郭（上下のまぶた）。右は対象者の右目（画面の左側）。
EYE_CONTOUR = {
    "right": (33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246),
    "left": (362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398),
}
# 下まぶたの線（目尻から目頭、または目頭から目尻。両端は含めない）。
LOWER_LID = {
    "right": (7, 163, 144, 145, 153, 154, 155),
    "left": (382, 381, 380, 374, 373, 390, 249),
}
EYE_CORNERS = {"right": (33, 133), "left": (362, 263)}
CHEEK_CONTOUR = {
    "right": (116, 117, 118, 101, 36, 205, 187, 123),
    "left": (345, 346, 347, 330, 266, 425, 411, 352),
}
LIPS_OUTER = (61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146)
LIPS_INNER = (78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95)
BROW_UPPER = (105, 66, 334, 296)
FOREHEAD_TOP = 10

CHEEK_SHRINK = 0.7  # 輪郭の縁（耳・ひげ・髪）を避けるため、重心へ寄せる割合
UNDER_EYE_NEAR = 0.15  # 下まぶたからの距離（目の幅に対する比）
UNDER_EYE_FAR = 0.50
FOREHEAD_HALF_WIDTH = 0.35  # 両目の間隔に対する比


@dataclass(frozen=True)
class Circle:
    cx: float
    cy: float
    r: float


@dataclass(frozen=True)
class Regions:
    width: int
    height: int
    iris: dict[str, Circle]
    eye: dict[str, np.ndarray]
    cheek: dict[str, np.ndarray]
    under_eye: dict[str, np.ndarray]
    forehead: np.ndarray
    lips_outer: np.ndarray
    lips_inner: np.ndarray


def polygon_mask(polygon: np.ndarray, height: int, width: int) -> np.ndarray:
    canvas = Image.new("L", (width, height), 0)
    ImageDraw.Draw(canvas).polygon([(float(x), float(y)) for x, y in polygon], fill=1, outline=1)
    return np.asarray(canvas, dtype=bool)


def circle_mask(circle: Circle, height: int, width: int) -> np.ndarray:
    yy, xx = np.mgrid[0:height, 0:width]
    return (xx - circle.cx) ** 2 + (yy - circle.cy) ** 2 <= circle.r**2


def distance_map(circle: Circle, height: int, width: int) -> np.ndarray:
    yy, xx = np.mgrid[0:height, 0:width]
    return np.hypot(xx - circle.cx, yy - circle.cy)


def _shrink(polygon: np.ndarray, factor: float) -> np.ndarray:
    center = polygon.mean(axis=0)
    return center + (polygon - center) * factor


def build_regions(landmarks: np.ndarray, width: int, height: int) -> Regions:
    """landmarks: [478, 3]（x・y は 0〜1）。"""
    xy = landmarks[:, :2].astype(np.float64) * np.array([width, height], dtype=np.float64)

    def points(indices: tuple[int, ...]) -> np.ndarray:
        return xy[list(indices)]

    iris = {}
    for side, spec in (("right", IRIS_RIGHT), ("left", IRIS_LEFT)):
        center = xy[spec["center"]]
        radius = float(np.mean(np.linalg.norm(xy[list(spec["ring"])] - center, axis=1)))
        iris[side] = Circle(float(center[0]), float(center[1]), radius)

    # 顔の座標系: u は右目から左目への向き（画面の右）、v は u に直交する下向き。
    eye_vector = xy[IRIS_LEFT["center"]] - xy[IRIS_RIGHT["center"]]
    interocular = float(np.linalg.norm(eye_vector))
    u = eye_vector / max(interocular, 1e-9)
    v = np.array([-u[1], u[0]])
    middle = (xy[IRIS_LEFT["center"]] + xy[IRIS_RIGHT["center"]]) / 2.0

    under_eye = {}
    for side in SIDES:
        inner, outer = (xy[i] for i in EYE_CORNERS[side])
        eye_width = float(np.linalg.norm(outer - inner))
        lid = points(LOWER_LID[side])
        under_eye[side] = np.vstack(
            [lid + v * UNDER_EYE_NEAR * eye_width, (lid + v * UNDER_EYE_FAR * eye_width)[::-1]]
        )

    brow_v = float(np.mean((points(BROW_UPPER) - middle) @ v))
    top_v = float((xy[FOREHEAD_TOP] - middle) @ v)
    span = brow_v - top_v
    near, far = top_v + 0.20 * span, brow_v - 0.25 * span
    half = FOREHEAD_HALF_WIDTH * interocular
    forehead = np.array(
        [middle + u * x + v * y for x, y in ((-half, near), (half, near), (half, far), (-half, far))]
    )

    return Regions(
        width=width,
        height=height,
        iris=iris,
        eye={side: points(EYE_CONTOUR[side]) for side in SIDES},
        cheek={side: _shrink(points(CHEEK_CONTOUR[side]), CHEEK_SHRINK) for side in SIDES},
        under_eye=under_eye,
        forehead=forehead,
        lips_outer=points(LIPS_OUTER),
        lips_inner=points(LIPS_INNER),
    )


def sclera_mask(regions: Regions) -> np.ndarray:
    """白目の領域: 目の輪郭の内側から、虹彩（少し広げた円）を除いたもの。"""
    height, width = regions.height, regions.width
    mask = np.zeros((height, width), dtype=bool)
    for side in SIDES:
        iris = regions.iris[side]
        widened = Circle(iris.cx, iris.cy, iris.r * 1.3)
        mask |= polygon_mask(regions.eye[side], height, width) & ~circle_mask(widened, height, width)
    return mask
