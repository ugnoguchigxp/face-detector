"""ヘモグロビンとメラニンの指標（Tsumura et al., SIGGRAPH 2003 の考え方）。

肌の画素を光学濃度（−log 線形 RGB）に直すと、メラニンとヘモグロビンの量は、色素ごとの吸収の向き
（RGB の 3 成分のベクトル）の足し合わせで表せ、照明の強さ・陰影は 3 色に等しく効く成分になる。
そこで、濃度の平均を {メラニン, ヘモグロビン, 陰影} の 3 本のベクトルへ分解し、前 2 つの係数を指標にする。

色素ベクトルは、可視域の代表波長（R 610nm、G 540nm、B 450nm）での吸収の比から作った近似値である。
- メラニン（真性メラニン）: 吸収は波長の −3.33 乗に比例（Jacques, "Optical properties of biological
  tissues: a review", Phys. Med. Biol. 58, 2013）→ R : G : B = 1 : 1.50 : 2.75
- ヘモグロビン（酸化型）: モル吸光係数（Prahl, Oregon Medical Laser Center の公開表）が、
  610nm で小さく、540nm（β 帯）と 450nm で大きい → R : G : B = 0.05 : 0.65 : 0.76
カメラの分光感度は機種ごとに違うため、**絶対値に意味は無く、同じ人・同じ環境での比較にだけ使う**。
"""

from __future__ import annotations

import numpy as np

from fd_appearance.white_balance import srgb_to_linear

MELANIN_OD = np.array([1.00, 1.50, 2.75]) / np.linalg.norm([1.00, 1.50, 2.75])
HEMOGLOBIN_OD = np.array([0.05, 0.65, 0.76]) / np.linalg.norm([0.05, 0.65, 0.76])
SHADING_OD = np.ones(3) / np.sqrt(3.0)
_BASIS = np.stack([MELANIN_OD, HEMOGLOBIN_OD, SHADING_OD], axis=1)
_MIN_LINEAR = 1.0 / 255.0 / 12.92  # 真っ黒の画素で対数が発散しないようにする下限


def optical_density(rgb_pixels: np.ndarray) -> np.ndarray:
    """画素（[n, 3] の sRGB uint8）の光学濃度の平均（3 成分）。"""
    linear = np.maximum(srgb_to_linear(rgb_pixels), _MIN_LINEAR)
    return -np.log(linear).mean(axis=0)


def pigment_indices(rgb_pixels: np.ndarray) -> tuple[float, float]:
    """（ヘモグロビン指標, メラニン指標）。"""
    melanin, hemoglobin, _ = np.linalg.solve(_BASIS, optical_density(rgb_pixels))
    return float(hemoglobin), float(melanin)
