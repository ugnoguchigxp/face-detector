"""確認用画像（overlay）と参照画像（正面・横向き）。

参照画像は個人の顔そのものなので、段階のディレクトリの外に書かず、ログにも出さない。
"""

from __future__ import annotations

from collections.abc import Iterable

import av
import cv2
import numpy as np
from fd_common.facemesh import KEYPOINT_LANDMARKS, named_points
from fd_common.video import iter_frames

REFERENCE_SIZE = 512
FACE_HEIGHT_MARGIN = 1.5
MULTI_FACE_BOX_MARGIN = 1.2
JPEG_QUALITY = 90
LINE_COLOR = (255, 215, 0)

# 計測線: (特徴点 A, 特徴点 B, 見出し, 寸法の項目名)
MEASURE_LINES: tuple[tuple[str, str, str, str], ...] = (
    ("cheek_l", "cheek_r", "W", "face.width"),
    ("forehead_top", "chin_tip", "H", "face.height"),
    ("pupil_l", "pupil_r", "IPD", "eyes.interpupillary"),
    ("nasion", "subnasale", "NL", "nose.length"),
    ("alar_l", "alar_r", "NW", "nose.width"),
    ("mouth_corner_l", "mouth_corner_r", "MW", "mouth.width"),
)


def initials(name: str) -> str:
    """特徴点の名前の頭文字（`brow_peak_l` → `BPL`）。1語の名前は先頭の 2 文字（`subnasale` → `SU`）。"""
    words = name.split("_")
    if len(words) == 1:
        return name[:2].upper()
    return "".join(word[0] for word in words).upper()


def frame_pixels(landmarks: np.ndarray, width: int, height: int) -> np.ndarray:
    """0〜1 の点 [478, 3] を、画像の画素の座標 [478, 2] にする。"""
    return landmarks[:, :2].astype(np.float64) * np.array([width, height])


def keypoint_pixels(pixels: np.ndarray) -> dict[str, np.ndarray]:
    """画素の座標 [478, 2] から、名前付きの特徴点の画素の座標を取り出す。"""
    return {name: np.asarray(point) for name, point in named_points(pixels).items()}


def read_frames(path: str, indices: Iterable[int]) -> dict[int, np.ndarray]:
    """動画から、指定した番号のフレーム（RGB）を読む。読めない（動画が無い、短い）ものは含めない。"""
    wanted = sorted(set(indices))
    if not wanted:
        return {}
    found: dict[int, np.ndarray] = {}
    try:
        for frame in iter_frames(path, stop=wanted[-1] + 1):
            if frame.index in wanted:
                found[frame.index] = frame.rgb
    except (OSError, av.error.FFmpegError, IndexError):
        return found
    return found


def _int(point: np.ndarray) -> tuple[int, int]:
    x, y = np.round(point).astype(int)
    return int(x), int(y)


def _label(
    image: np.ndarray, text: str, origin: tuple[int, int], scale: float, color: tuple[int, int, int]
) -> None:
    thickness = max(1, round(scale * 2))
    font = cv2.FONT_HERSHEY_SIMPLEX
    cv2.putText(image, text, origin, font, scale, (0, 0, 0), thickness + 2, cv2.LINE_AA)
    cv2.putText(image, text, origin, font, scale, color, thickness, cv2.LINE_AA)


def draw_overlay(rgb: np.ndarray, pixels: np.ndarray, values: dict[str, float | None]) -> np.ndarray:
    """特徴点（名前の頭文字つき）と、主な寸法の線と mm の値を重ねた画像を返す。

    values は寸法の項目名 → mm の値（`spec.json` の値。None は値を書かない）。
    """
    image = np.ascontiguousarray(rgb.copy())
    scale = max(0.4, image.shape[1] / 1600.0)
    points = keypoint_pixels(pixels)
    line_height = round(28 * scale)
    for row, (first, second, title, name) in enumerate(MEASURE_LINES):
        a, b = points[first], points[second]
        cv2.line(image, _int(a), _int(b), LINE_COLOR, 1, cv2.LINE_AA)
        # 線の見出しは、重ならないよう線ごとに位置をずらす。値は左上の凡例に書く。
        tag = a + (b - a) * (0.15 + 0.12 * row)
        _label(image, title, _int(tag), scale * 0.9, LINE_COLOR)
        value = values.get(name)
        text = f"{title} {'-' if value is None else f'{value:.1f}'} mm"
        _label(image, text, (round(10 * scale), line_height * (row + 1)), scale, LINE_COLOR)
    radius = max(2, round(scale * 4))
    for name in KEYPOINT_LANDMARKS:
        x, y = _int(points[name])
        cv2.circle(image, (x, y), radius, (255, 40, 40), -1, cv2.LINE_AA)
        _label(image, initials(name), (x + radius + 1, y - radius), scale * 0.7, (255, 255, 255))
    return image


def crop_side(pixels: np.ndarray, box: np.ndarray | None, face_count_max: int) -> float:
    """切り出す正方形の一辺（画素）。顔の高さの 1.5 倍。同時に複数の顔が映る動画では、
    他の人の顔が入らないよう、対象者の顔の枠の 1.2 倍に狭める。

    box は対象者の顔の枠（x0, y0, x1, y1。画素）。
    """
    if face_count_max >= 2 and box is not None:
        return MULTI_FACE_BOX_MARGIN * float(max(box[2] - box[0], box[3] - box[1]))
    points = keypoint_pixels(pixels)
    return FACE_HEIGHT_MARGIN * float(np.linalg.norm(points["forehead_top"] - points["chin_tip"]))


def reference_transform(pixels: np.ndarray, side: float, *, center_on_pupils: bool) -> np.ndarray:
    """画像 → 参照画像の 2×3 の変換。両瞳孔が水平になるよう回し、顔を中央に置いて 512px にする。

    横は、正面では両瞳孔の中点、横向きでは顔の点の左右の端の中央に置く。縦は、額の上端とあご先の中央に置く。
    """
    points = keypoint_pixels(pixels)
    across = points["pupil_l"] - points["pupil_r"]
    angle = float(np.degrees(np.arctan2(across[1], across[0])))
    pivot = (points["pupil_l"] + points["pupil_r"]) / 2.0
    turn = np.vstack([cv2.getRotationMatrix2D((float(pivot[0]), float(pivot[1])), angle, 1.0), [0, 0, 1]])

    def turned(array: np.ndarray) -> np.ndarray:
        return array @ turn[:2, :2].T + turn[:2, 2]

    middle_y = float(turned(np.array([points["forehead_top"], points["chin_tip"]]))[:, 1].mean())
    everything = turned(pixels)
    middle_x = (
        float(turned(pivot[None, :])[0, 0])
        if center_on_pupils
        else float((everything[:, 0].min() + everything[:, 0].max()) / 2.0)
    )
    zoom = REFERENCE_SIZE / side
    center = REFERENCE_SIZE / 2.0
    fit = np.array([[zoom, 0, center - zoom * middle_x], [0, zoom, center - zoom * middle_y], [0, 0, 1]])
    return (fit @ turn)[:2]


def reference_image(rgb: np.ndarray, transform: np.ndarray) -> np.ndarray:
    return cv2.warpAffine(
        rgb,
        transform,
        (REFERENCE_SIZE, REFERENCE_SIZE),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0),
    )


def encode_jpeg(rgb: np.ndarray) -> bytes:
    ok, buffer = cv2.imencode(
        ".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY]
    )
    if not ok:
        raise RuntimeError("JPEG encoding failed")
    return buffer.tobytes()
