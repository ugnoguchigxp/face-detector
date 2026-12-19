"""外見の段階（appearance）の結果から、色を写す。この段階で色を測り直さない。"""

from __future__ import annotations

import re
from typing import Any

import numpy as np

HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
D65 = np.array([0.95047, 1.0, 1.08883])
_XYZ_TO_RGB = np.array(
    [
        [3.2404542, -1.5371385, -0.4985314],
        [-0.9692660, 1.8760108, 0.0415560],
        [0.0556434, -0.2040259, 1.0572252],
    ]
)


def lab_to_hex(lab: list[float]) -> str:
    """CIE L*a*b*（D65）を sRGB の `#RRGGBB` にする。範囲の外は丸める。"""
    lightness, a, b = (float(value) for value in lab)
    fy = (lightness + 16.0) / 116.0
    f = np.array([fy + a / 500.0, fy, fy - b / 200.0])
    cubed = f**3
    xyz = np.where(cubed > 216.0 / 24389.0, cubed, (116.0 * f - 16.0) / (24389.0 / 27.0)) * D65
    linear = np.clip(_XYZ_TO_RGB @ xyz, 0.0, 1.0)
    encoded = np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * np.power(linear, 1 / 2.4) - 0.055)
    red, green, blue = np.round(np.clip(encoded, 0.0, 1.0) * 255).astype(int)
    return f"#{red:02X}{green:02X}{blue:02X}"


def _metric(result: dict[str, Any], key: str) -> dict[str, Any] | None:
    return next((metric for metric in result.get("metrics", []) if metric.get("key") == key), None)


def _hex(result: dict[str, Any], key: str) -> str | None:
    metric = _metric(result, key)
    value = None if metric is None else metric.get("detail", {}).get("hex")
    return value.upper() if isinstance(value, str) and HEX.match(value) else None


def _lip(result: dict[str, Any]) -> str | None:
    metric = _metric(result, "appearance.complexion_redness")
    lab = None if metric is None else metric.get("detail", {}).get("lipLab")
    if isinstance(lab, list) and len(lab) == 3 and all(isinstance(value, int | float) for value in lab):
        return lab_to_hex(lab)
    return None


def colors_from_appearance(result: dict[str, Any] | None) -> dict[str, str | None]:
    """`ctx.dep_result("appearance")` から、肌・髪・瞳・唇の色（`#RRGGBB`）。無い項目は None。"""
    if result is None:
        return {"skin": None, "hair": None, "iris": None, "lip": None}
    return {
        "skin": _hex(result, "appearance.skin_tone"),
        "hair": _hex(result, "appearance.hair_color"),
        "iris": _hex(result, "appearance.eye_color"),
        "lip": _lip(result),
    }
