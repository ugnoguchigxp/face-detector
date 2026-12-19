"""MediaPipe の顔の点（478 点）の番号と、標準の顔の形。

左右（`_l` / `_r`、`Left` / `Right`）は、すべて対象者自身から見た左右。
番号は MediaPipe の定義のまま。対象者の右目が 33（目尻）〜133（目頭）、左目が 362（目頭）〜263（目尻）。
"""

from __future__ import annotations

from functools import cache
from pathlib import Path

import numpy as np

LANDMARK_COUNT = 478
IRIS_DIAMETER_MM = 11.7

# MediaPipe Face Landmarker が返す表情係数の並び。
BLENDSHAPE_NAMES: tuple[str, ...] = (
    "_neutral",
    "browDownLeft",
    "browDownRight",
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
    "cheekPuff",
    "cheekSquintLeft",
    "cheekSquintRight",
    "eyeBlinkLeft",
    "eyeBlinkRight",
    "eyeLookDownLeft",
    "eyeLookDownRight",
    "eyeLookInLeft",
    "eyeLookInRight",
    "eyeLookOutLeft",
    "eyeLookOutRight",
    "eyeLookUpLeft",
    "eyeLookUpRight",
    "eyeSquintLeft",
    "eyeSquintRight",
    "eyeWideLeft",
    "eyeWideRight",
    "jawForward",
    "jawLeft",
    "jawOpen",
    "jawRight",
    "mouthClose",
    "mouthDimpleLeft",
    "mouthDimpleRight",
    "mouthFrownLeft",
    "mouthFrownRight",
    "mouthFunnel",
    "mouthLeft",
    "mouthLowerDownLeft",
    "mouthLowerDownRight",
    "mouthPressLeft",
    "mouthPressRight",
    "mouthPucker",
    "mouthRight",
    "mouthRollLower",
    "mouthRollUpper",
    "mouthShrugLower",
    "mouthShrugUpper",
    "mouthSmileLeft",
    "mouthSmileRight",
    "mouthStretchLeft",
    "mouthStretchRight",
    "mouthUpperUpLeft",
    "mouthUpperUpRight",
    "noseSneerLeft",
    "noseSneerRight",
)

# 虹彩。center は瞳孔の位置。ring の 0 番目と 2 番目が横の両端、1 番目と 3 番目が縦の両端。
IRIS_RIGHT = {"center": 468, "ring": (469, 470, 471, 472)}
IRIS_LEFT = {"center": 473, "ring": (474, 475, 476, 477)}

# 契約 §10 の特徴点 → 点の番号（複数あるものは、その平均の位置）。
KEYPOINT_LANDMARKS: dict[str, tuple[int, ...]] = {
    "pupil_l": (473,),
    "pupil_r": (468,),
    "eye_inner_l": (362,),
    "eye_inner_r": (133,),
    "eye_outer_l": (263,),
    "eye_outer_r": (33,),
    "eye_top_l": (386,),
    "eye_top_r": (159,),
    "eye_bottom_l": (374,),
    "eye_bottom_r": (145,),
    "brow_inner_l": (336,),
    "brow_inner_r": (107,),
    "brow_peak_l": (334,),
    "brow_peak_r": (105,),
    "brow_outer_l": (300,),
    "brow_outer_r": (70,),
    "nasion": (168,),
    "nose_tip": (4,),
    "subnasale": (2,),
    "alar_l": (358,),
    "alar_r": (129,),
    "mouth_corner_l": (291,),
    "mouth_corner_r": (61,),
    "lip_top": (0,),
    "stomion": (13, 14),
    "lip_bottom": (17,),
    "chin_tip": (152,),
    "jaw_angle_l": (397,),
    "jaw_angle_r": (172,),
    "cheek_l": (454,),
    "cheek_r": (234,),
    "forehead_top": (10,),
}

# 寸法の計算にだけ使う補助の点（契約の特徴点には含めない）。
AUX_LANDMARKS: dict[str, tuple[int, ...]] = {
    "chin_side_l": (400,),  # 口角の真下あたりの輪郭
    "chin_side_r": (176,),
    "nose_bridge_l": (399,),  # 鼻筋の中ほどの左右
    "nose_bridge_r": (174,),
    "forehead_side_l": (284,),  # 額の幅
    "forehead_side_r": (54,),
    "jaw_upper_l": (361,),  # あごの角より耳側の輪郭
    "jaw_upper_r": (132,),
    "jaw_lower_l": (379,),  # あごの角よりあご先側の輪郭
    "jaw_lower_r": (150,),
}

_OBJ = Path(__file__).parent / "data" / "canonical_face_model.obj"


@cache
def _canonical() -> np.ndarray:
    vertices = [
        [float(value) for value in line.split()[1:4]]
        for line in _OBJ.read_text(encoding="utf-8").splitlines()
        if line.startswith("v ")
    ]
    mesh = np.asarray(vertices, dtype=np.float64) * 10.0  # cm → mm
    points = np.zeros((LANDMARK_COUNT, 3), dtype=np.float64)
    points[:468] = mesh
    radius = IRIS_DIAMETER_MM / 2.0
    for iris, (inner, outer, top, bottom) in (
        (IRIS_RIGHT, (133, 33, 159, 145)),
        (IRIS_LEFT, (362, 263, 386, 374)),
    ):
        center = np.array(
            [
                (mesh[inner, 0] + mesh[outer, 0]) / 2.0,
                (mesh[top, 1] + mesh[bottom, 1]) / 2.0,
                (mesh[top, 2] + mesh[bottom, 2]) / 2.0,
            ]
        )
        points[iris["center"]] = center
        for index, offset in zip(
            iris["ring"], ((radius, 0), (0, radius), (-radius, 0), (0, -radius)), strict=True
        ):
            points[index] = center + np.array([offset[0], offset[1], 0.0])
    return points


def canonical_points() -> np.ndarray:
    """標準の顔の形。[478, 3]、mm。+x は対象者の左、+y は上、+z は前方（契約 §10 と同じ向き）。

    MediaPipe の canonical face model（Apache-2.0）に、直径 11.7mm の虹彩の点を足したもの。
    原点は両瞳孔の中点。
    """
    points = _canonical()
    origin = (points[IRIS_LEFT["center"]] + points[IRIS_RIGHT["center"]]) / 2.0
    return points - origin


def named_points(
    points: np.ndarray, table: dict[str, tuple[int, ...]] | None = None
) -> dict[str, np.ndarray]:
    """点の配列（最後の2軸が [478, 3]）から、名前付きの点を取り出す。"""
    return {
        name: points[..., list(indices), :].mean(axis=-2)
        for name, indices in (table or KEYPOINT_LANDMARKS).items()
    }


def _tilt(inner: np.ndarray, outer: np.ndarray) -> float:
    """鼻側から外側への線の角度（度）。外側が上がると正。"""
    return float(np.degrees(np.arctan2(outer[1] - inner[1], abs(outer[0] - inner[0]))))


def _angle_at(corner: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
    """corner から a と b へ向かう線のなす角（度）。正面から見た値（x と y だけを使う）。"""
    u, v = (a - corner)[:2], (b - corner)[:2]
    cosine = float(u @ v / (np.linalg.norm(u) * np.linalg.norm(v)))
    return float(np.degrees(np.arccos(np.clip(cosine, -1.0, 1.0))))


def measure_keypoints(key: dict[str, np.ndarray], aux: dict[str, np.ndarray]) -> dict[str, float]:
    """頭に固定した座標系（mm）の特徴点から、契約 §10 の各寸法を計算する（正解の定義）。

    幅・高さ・角度は x と y だけを使う。奥行き（tipProjection、chinProjection）だけ z を使う。
    """

    def dx(a: str, b: str, table: dict[str, np.ndarray] = key) -> float:
        return float(abs(table[a][0] - table[b][0]))

    def dy(a: str, b: str) -> float:
        return float(abs(key[a][1] - key[b][1]))

    def flat(a: str, b: str) -> float:
        return float(np.linalg.norm((key[a] - key[b])[:2]))

    values: dict[str, float] = {
        "face.height": dy("forehead_top", "chin_tip"),
        "face.width": dx("cheek_l", "cheek_r"),
        "face.jawWidth": dx("jaw_angle_l", "jaw_angle_r"),
        "face.chinWidth": dx("chin_side_l", "chin_side_r", aux),
        "eyes.interpupillary": flat("pupil_l", "pupil_r"),
        "eyes.innerDistance": flat("eye_inner_l", "eye_inner_r"),
        "eyes.outerDistance": flat("eye_outer_l", "eye_outer_r"),
        "nose.length": dy("nasion", "subnasale"),
        "nose.width": dx("alar_l", "alar_r"),
        "nose.bridgeWidth": dx("nose_bridge_l", "nose_bridge_r", aux),
        "nose.tipProjection": float(key["nose_tip"][2] - key["subnasale"][2]),
        "mouth.width": flat("mouth_corner_l", "mouth_corner_r"),
        "mouth.upperLipHeight": dy("lip_top", "stomion"),
        "mouth.lowerLipHeight": dy("stomion", "lip_bottom"),
        "mouth.philtrum": dy("subnasale", "lip_top"),
        "jaw.chinHeight": dy("lip_bottom", "chin_tip"),
        "jaw.chinProjection": float(key["chin_tip"][2] - key["subnasale"][2]),
        "asymmetry.eyeHeightDiff": float(key["pupil_l"][1] - key["pupil_r"][1]),
        "asymmetry.browHeightDiff": float(key["brow_peak_l"][1] - key["brow_peak_r"][1]),
        "asymmetry.mouthCornerDiff": float(key["mouth_corner_l"][1] - key["mouth_corner_r"][1]),
        "asymmetry.noseDeviation": float(key["nose_tip"][0] - (key["pupil_l"][0] + key["pupil_r"][0]) / 2.0),
    }
    values["face.widthToHeight"] = values["face.width"] / values["face.height"]
    brow_y = (key["brow_inner_l"][1] + key["brow_inner_r"][1]) / 2.0
    thirds = {
        "upper": key["forehead_top"][1] - brow_y,
        "middle": brow_y - key["subnasale"][1],
        "lower": key["subnasale"][1] - key["chin_tip"][1],
    }
    total = sum(thirds.values())
    for name, length in thirds.items():
        values[f"face.thirds.{name}"] = float(length / total)
    corner_tilts = []
    jaw_angles = []
    for side, suffix in (("left", "l"), ("right", "r")):
        inner, outer = key[f"eye_inner_{suffix}"], key[f"eye_outer_{suffix}"]
        open_height = dy(f"eye_top_{suffix}", f"eye_bottom_{suffix}")
        values[f"eyes.{side}.width"] = flat(f"eye_inner_{suffix}", f"eye_outer_{suffix}")
        values[f"eyes.{side}.openHeight"] = open_height
        values[f"eyes.{side}.tiltDeg"] = _tilt(inner, outer)
        values[f"eyes.{side}.irisVisibleRatio"] = min(1.0, open_height / IRIS_DIAMETER_MM)
        brow_inner, brow_outer = key[f"brow_inner_{suffix}"], key[f"brow_outer_{suffix}"]
        peak = key[f"brow_peak_{suffix}"]
        along = (brow_outer - brow_inner)[:2]
        offset = (peak - brow_inner)[:2]
        values[f"brows.{side}.length"] = float(np.linalg.norm(along))
        values[f"brows.{side}.archHeight"] = float(
            abs(along[0] * offset[1] - along[1] * offset[0]) / np.linalg.norm(along)
        )
        values[f"brows.{side}.tiltDeg"] = _tilt(brow_inner, brow_outer)
        values[f"brows.{side}.toEyeDistance"] = float(abs(peak[1] - key[f"eye_top_{suffix}"][1]))
        corner_tilts.append(_tilt(key["stomion"], key[f"mouth_corner_{suffix}"]))
        jaw_angles.append(
            _angle_at(key[f"jaw_angle_{suffix}"], aux[f"jaw_upper_{suffix}"], aux[f"jaw_lower_{suffix}"])
        )
    values["mouth.cornerTiltDeg"] = float(np.mean(corner_tilts))
    values["jaw.angleDeg"] = float(np.mean(jaw_angles))
    return values
