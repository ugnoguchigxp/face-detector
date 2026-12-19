// 指標・分類・単位の日本語名。分類名は英語の識別子で届く。未知の識別子はそのまま出す（落とさない）。

/** 表から名前を引く。表に無い識別子（`constructor` なども含む）はそのまま返す。 */
export function labelOf(
	table: Readonly<Record<string, string>>,
	id: string,
): string {
	return Object.hasOwn(table, id) ? (table[id] as string) : id;
}

/** 目・髪の色の分類。 */
export const COLOR_LABELS: Readonly<Record<string, string>> = {
	brown_dark: "濃い茶色",
	brown: "茶色",
	hazel: "ヘーゼル（茶色みのある緑）",
	green: "緑色",
	blue: "青色",
	gray: "灰色",
	black: "黒色",
	blond: "明るい金色",
	red: "赤みのある色",
	gray_white: "白髪・灰色",
};

/** 表情の分類。観察された表情の名前であり、内面の感情ではない。 */
export const EXPRESSION_LABELS: Readonly<Record<string, string>> = {
	neutral: "平静な表情",
	happy: "笑顔",
	sad: "悲しげな表情",
	surprise: "驚きの表情",
	fear: "恐れの表情",
	disgust: "嫌悪の表情",
	anger: "怒りの表情",
	contempt: "軽蔑の表情",
};

/** くまの種類（目の下の色の傾向）。 */
export const DARK_CIRCLE_TYPE_LABELS: Readonly<Record<string, string>> = {
	none: "目立った差は見られない",
	pigmented: "茶色みのある影のように見える",
	vascular: "青〜赤紫みのある影のように見える",
};

/** 使えない区間の理由（前処理の品質判定）。 */
export const QUALITY_REASON_LABELS: Readonly<Record<string, string>> = {
	no_face: "顔が見えない",
	face_too_small: "顔が小さい",
	too_dark: "暗すぎる",
	too_bright: "明るすぎる",
	too_much_motion: "動きが大きい",
	low_fps: "フレームレートが低い",
};

/** 人種の推定の区分（モデルの区分名）。 */
export const ETHNICITY_LABELS: Readonly<Record<string, string>> = {
	white: "白人系",
	black: "黒人系",
	asian: "アジア系",
	east_asian: "東アジア系",
	southeast_asian: "東南アジア系",
	indian: "インド系",
	middle_eastern: "中東系",
	latino_hispanic: "ラテン系",
};

/** 顔の筋肉の動き（Action Unit）。 */
export const AU_LABELS: Readonly<Record<string, string>> = {
	AU01: "眉の内側を上げる",
	AU02: "眉の外側を上げる",
	AU04: "眉を下げる・寄せる",
	AU05: "上まぶたを上げる",
	AU06: "頬を上げる",
	AU07: "まぶたを緊張させる",
	AU09: "鼻にしわを寄せる",
	AU10: "上唇を上げる",
	AU12: "口角を上げる",
	AU14: "えくぼを作る",
	AU15: "口角を下げる",
	AU17: "あごを上げる",
	AU20: "唇を横に引く",
	AU23: "唇を固く結ぶ",
	AU25: "唇を開く",
	AU26: "あごを下げる",
	AU45: "瞬目",
};

/** AU の表示名（例: `AU12 口角を上げる`）。未知の AU は識別子のまま。 */
export function auLabel(name: string): string {
	return Object.hasOwn(AU_LABELS, name) ? `${name} ${AU_LABELS[name]}` : name;
}

/** 指標カードの見出し。 */
export const METRIC_LABELS = {
	heartRate: "心拍",
	respRate: "呼吸",
	blinkRate: "瞬目",
	perclos: "目を閉じている割合",
	hrv: "心拍変動",
	eyeColor: "目の色",
	hairColor: "髪の色",
	skinTone: "肌の色（Monk の段階 1〜10）",
	darkCircle: "くま（目の下と頬の明るさの差 ΔL*）",
	redness: "血色（a*）",
	dominantExpression: "最も多い表情",
	valence: "快・不快（−1〜1）",
	arousal: "覚醒度（−1〜1）",
} as const;
