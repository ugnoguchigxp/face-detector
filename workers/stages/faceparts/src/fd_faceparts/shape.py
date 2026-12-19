"""顔の形の分類。

3 つの比（いずれも `spec.json` の寸法から、フレームごとの値の中央値で求める）から、順に判定する。

- widthToHeight = 顔の幅 ÷ 顔の高さ（高さは額の上端の点〜あご先。生え際ではない）
- jawToCheek = あごの角の幅 ÷ 頬の幅
- foreheadToCheek = 額の幅 ÷ 頬の幅

| 順 | 分類 | 条件 |
| --- | --- | --- |
| 1 | long（面長） | widthToHeight < 0.80 |
| 2 | square（四角） | jawToCheek ≥ 0.85（あごの幅が頬の幅に近い） |
| 3 | heart（逆三角） | jawToCheek < 0.70 かつ foreheadToCheek ≥ 0.80（額が広く、あごが細い） |
| 4 | round（丸） | widthToHeight ≥ 0.92 |
| 5 | oval（卵形） | 上のどれでもない |

根拠: MediaPipe の標準の顔の形（widthToHeight 0.87、jawToCheek 0.78、foreheadToCheek 0.82）が oval になること、
一般に面長は幅が高さの 8 割に満たず、丸顔は幅が高さに近いこと。**境界値は暫定の目安で、多数の実測で
調整したものではない**（顔の高さに生え際を含まないため、通常の「面長・丸顔」の基準より幅の比が大きく出る）。
境界の近くでは、分類の確からしさ（`margin`）が下がる。
"""

from __future__ import annotations

LONG_WIDTH_TO_HEIGHT = 0.80
SQUARE_JAW_TO_CHEEK = 0.85
HEART_JAW_TO_CHEEK = 0.70
HEART_FOREHEAD_TO_CHEEK = 0.80
ROUND_WIDTH_TO_HEIGHT = 0.92

_THRESHOLDS = (
    (0, LONG_WIDTH_TO_HEIGHT),
    (0, ROUND_WIDTH_TO_HEIGHT),
    (1, SQUARE_JAW_TO_CHEEK),
    (1, HEART_JAW_TO_CHEEK),
    (2, HEART_FOREHEAD_TO_CHEEK),
)


def classify_shape(width_to_height: float, jaw_to_cheek: float, forehead_to_cheek: float) -> str:
    if width_to_height < LONG_WIDTH_TO_HEIGHT:
        return "long"
    if jaw_to_cheek >= SQUARE_JAW_TO_CHEEK:
        return "square"
    if jaw_to_cheek < HEART_JAW_TO_CHEEK and forehead_to_cheek >= HEART_FOREHEAD_TO_CHEEK:
        return "heart"
    if width_to_height >= ROUND_WIDTH_TO_HEIGHT:
        return "round"
    return "oval"


def margin(width_to_height: float, jaw_to_cheek: float, forehead_to_cheek: float) -> float:
    """分類を変える最も近い境界値までの距離（境界値に対する比）。0 に近いほど、分類が入れ替わりやすい。"""
    values = [width_to_height, jaw_to_cheek, forehead_to_cheek]
    current = classify_shape(*values)
    nearest = float("inf")
    for index, threshold in _THRESHOLDS:
        crossed = list(values)
        # 条件は「< しきい値」か「>= しきい値」の形なので、反対側はしきい値ちょうど、またはそのすぐ下。
        crossed[index] = threshold - 1e-9 if values[index] >= threshold else threshold
        if classify_shape(*crossed) != current:
            nearest = min(nearest, abs(values[index] - threshold) / threshold)
    return nearest


def shape_confidence(width_to_height: float, jaw_to_cheek: float, forehead_to_cheek: float) -> float:
    """境界から 10% 以上離れていれば 0.9、境界上では 0.4。"""
    return round(min(0.9, 0.4 + 5.0 * min(1.0, margin(width_to_height, jaw_to_cheek, forehead_to_cheek))), 2)
