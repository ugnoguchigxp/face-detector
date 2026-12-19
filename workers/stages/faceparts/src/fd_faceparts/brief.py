"""`modeling-brief.md`（モデリング用の説明書）の生成。数値はすべて `spec.json` の内容から作る。"""

from __future__ import annotations

from typing import Any

HEADINGS = (
    "この資料について",
    "座標系",
    "全体",
    "目",
    "眉",
    "鼻",
    "口",
    "あご",
    "左右差",
    "色",
    "特徴点の座標",
    "信頼度が低い項目",
    "測っていないもの",
    "備考",
    "添付",
    "web-blender での使い方",
)

UNIT_LABELS = {"mm": "mm", "deg": "度", "ratio": "比"}
COLOR_LABELS = {"skin": "肌", "hair": "髪", "iris": "瞳", "lip": "唇"}

SECTIONS: dict[str, tuple[tuple[str, str], ...]] = {
    "全体": (
        ("face.height", "顔の高さ（額の上端の点〜あご先。生え際までではない）"),
        ("face.width", "顔の幅（頬骨の位置）"),
        ("face.jawWidth", "あごの角の位置の幅"),
        ("face.chinWidth", "あご先の幅"),
        ("face.widthToHeight", "幅 ÷ 高さ"),
        ("face.thirds.upper", "縦の比: 額（額の上端〜眉の内側の中点）"),
        ("face.thirds.middle", "縦の比: 鼻（眉の内側の中点〜鼻の下）"),
        ("face.thirds.lower", "縦の比: 口元（鼻の下〜あご先）"),
    ),
    "目": (
        ("eyes.interpupillary", "瞳孔間"),
        ("eyes.innerDistance", "目頭間"),
        ("eyes.outerDistance", "目尻間"),
        *(
            (f"eyes.{side}.{item}", f"{label}の目: {text}")
            for side, label in (("left", "左"), ("right", "右"))
            for item, text in (
                ("width", "幅（目頭〜目尻）"),
                ("openHeight", "開いた高さ"),
                ("tiltDeg", "傾き（目尻が上がると正）"),
                ("irisVisibleRatio", "虹彩の見えている割合"),
            )
        ),
    ),
    "眉": tuple(
        (f"brows.{side}.{item}", f"{label}の眉: {text}")
        for side, label in (("left", "左"), ("right", "右"))
        for item, text in (
            ("length", "長さ（内側〜外側）"),
            ("archHeight", "山の高さ"),
            ("tiltDeg", "傾き（外側が上がると正）"),
            ("toEyeDistance", "眉の山から目の上端までの距離"),
        )
    ),
    "鼻": (
        ("nose.length", "長さ（付け根〜鼻の下）"),
        ("nose.width", "幅（小鼻）"),
        ("nose.bridgeWidth", "鼻筋の幅"),
        ("nose.tipProjection", "鼻先の高さ（鼻の下から前方への突出）"),
    ),
    "口": (
        ("mouth.width", "幅（口角間）"),
        ("mouth.upperLipHeight", "上唇の高さ"),
        ("mouth.lowerLipHeight", "下唇の高さ"),
        ("mouth.philtrum", "人中（鼻の下〜上唇の上端）"),
        ("mouth.cornerTiltDeg", "口角の傾き（上がると正）"),
    ),
    "あご": (
        ("jaw.angleDeg", "あごの角の角度（正面から見た値）"),
        ("jaw.chinHeight", "あごの高さ（下唇の下〜あご先）"),
        ("jaw.chinProjection", "あごの突出（鼻の下を基準にした前方への距離。負は後ろ）"),
    ),
    "左右差": (
        ("asymmetry.eyeHeightDiff", "目の高さの差（左 − 右）"),
        ("asymmetry.browHeightDiff", "眉の高さの差（左 − 右）"),
        ("asymmetry.mouthCornerDiff", "口角の高さの差（左 − 右）"),
        ("asymmetry.noseDeviation", "鼻先の x（中心線からのずれ。左が正）"),
    ),
}

NOT_MEASURED = "耳、頭の後ろ、髪型、まぶたの細部、歯"


def lookup(spec: dict[str, Any], dotted: str) -> dict[str, Any]:
    node: Any = spec
    for part in dotted.split("."):
        node = node[part]
    return node


def number(value: float | None, digits: int = 3) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


def table(spec: dict[str, Any], items: tuple[tuple[str, str], ...]) -> list[str]:
    lines = ["| 項目 | 値 | 単位 | 信頼度 |", "| --- | --- | --- | --- |"]
    for dotted, label in items:
        measure = lookup(spec, dotted)
        lines.append(
            f"| {label} | {number(measure['value'])} | {UNIT_LABELS[measure['unit']]}"
            f" | {number(measure['confidence'], 2)} |"
        )
    return lines


def low_confidence(spec: dict[str, Any], reasons: dict[str, str]) -> list[str]:
    lines = []
    for items in SECTIONS.values():
        for dotted, label in items:
            measure = lookup(spec, dotted)
            if measure["confidence"] < 0.5:
                reason = reasons.get(dotted, "フレーム間のばらつきまたは縮尺の信頼度が低いため")
                lines.append(f"- {label}（{dotted}、信頼度 {number(measure['confidence'], 2)}）: {reason}")
    return lines or ["- 該当する項目はありません。"]


def build_brief(
    spec: dict[str, Any],
    reasons: dict[str, str],
    attachments: list[tuple[str, str]],
    side_counts: tuple[int, int],
) -> str:
    """説明書の Markdown。attachments は（ファイル名, 説明）、side_counts は（左向き, 右向き）の枚数。"""
    scale, frames = spec["scale"], spec["frames"]
    out: list[str] = ["# 顔パーツの計測結果（モデリング用）", ""]

    def section(title: str, lines: list[str]) -> None:
        out.extend([f"## {title}", *lines, ""])

    section(
        "この資料について",
        [
            "動画から推定した参考値です。診断や個人の特定のためのものではありません。",
            f"縮尺は虹彩の横の直径を {scale['irisDiameterMm']}mm とみなして決めています"
            f"（{scale['mmPerPixel']} mm/画素、縮尺の信頼度 {number(scale['confidence'], 2)}）。"
            "この仮定による誤差（約 ±5%）が全寸法に乗ります。",
            f"測った枚数: 正面・無表情のフレーム {frames['used']} 枚"
            f"（頭の向き: yaw {frames['yawRangeDeg'][0]}〜{frames['yawRangeDeg'][1]} 度、"
            f"pitch {frames['pitchRangeDeg'][0]}〜{frames['pitchRangeDeg'][1]} 度）。"
            f"横向きのフレーム: 左向き {side_counts[0]} 枚、右向き {side_counts[1]} 枚（寸法には使わず、奥行きの確認と参照画像に使う）。",
            "各寸法の値はフレームごとの計算の中央値です。奥行き（z）を使う寸法は信頼度が低く、"
            "遠近の歪みは補正していません。合成データでの一致は計算の正しさの確認で、実物での精度の保証ではありません。",
        ],
    )
    section(
        "座標系",
        [
            "原点は両瞳孔の中点。+x は対象者自身の左（正面から見た画像の右側）、+y は上、+z は顔の前方。単位は mm。",
            "web-blender の原稿の座標系とは別なので、対応づけが必要です"
            "（`bun run wb scene` で現在の原稿の向きを確かめてから、寸法を写してください）。",
            f"`left` / `right` は対象者自身の左右です。座標系の表記: `{spec['coordinateSystem']}`",
        ],
    )
    for title, items in SECTIONS.items():
        lines = table(spec, items)
        if title == "全体":
            lines.append(f"| 顔の形 | {spec['face']['shape']} | | |")
        section(title, lines)
    colors = spec["colors"]
    section(
        "色",
        [
            "| 部位 | 色（16進） |",
            "| --- | --- |",
            *(
                f"| {label} | {colors[key] or '未取得（外見の分析結果が無い）'} |"
                for key, label in COLOR_LABELS.items()
            ),
        ],
    )
    section(
        "特徴点の座標",
        [
            "| 名前 | x | y | z |",
            "| --- | --- | --- | --- |",
            *(
                f"| {name} | {number(x)} | {number(y)} | {number(z)} |"
                for name, (x, y, z) in sorted(spec["keypoints"].items())
            ),
        ],
    )
    section("信頼度が低い項目", ["信頼度 0.5 未満の項目です。", *low_confidence(spec, reasons)])
    section(
        "測っていないもの",
        [f"{NOT_MEASURED}。これらは測れないため値を入れていません（推測で埋めないでください）。"],
    )
    section("備考", [f"- {note}" for note in spec["notes"]])
    section(
        "添付",
        [f"- `{name}`: {description}" for name, description in attachments],
    )
    section(
        "web-blender での使い方",
        [
            "1. `bun run wb scene` で現在の原稿と版を確認する。",
            "2. この資料の寸法と特徴点に合わせて、原稿を編集する（参照画像は見た目の確認用。"
            "詳細は web-blender の `docs/llm.md`）。",
            "3. `bun run wb propose` で提案し、確認して `bun run wb apply` で反映する。",
            "4. `bun run wb export` で書き出す。",
        ],
    )
    return "\n".join(out).rstrip() + "\n"
