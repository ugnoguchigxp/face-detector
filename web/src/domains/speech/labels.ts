// 分類・状態の日本語名（利用者に見える文言）。

const EMOTION_LABELS: Record<string, string> = {
	neutral: "平静",
	happy: "明るい調子",
	sad: "沈んだ調子",
	anger: "強い調子",
	angry: "強い調子",
	other: "その他",
	unknown: "分類できない",
	fear: "緊張した調子",
	surprise: "驚いたような調子",
	disgust: "嫌悪のような調子",
	calm: "穏やか",
};

/** 声の感情の分類名。未知の名前はそのまま返す。 */
export function emotionLabel(name: string): string {
	return EMOTION_LABELS[name] ?? name;
}

const LANGUAGE_LABELS: Record<string, string> = {
	ja: "日本語",
	en: "英語",
};

export function languageLabel(code: string): string {
	return LANGUAGE_LABELS[code] ?? code;
}

export type VsrState =
	| "ok"
	| "unsupported_language"
	| "low_quality"
	| "model_unavailable";

/** 読唇の状態ごとの案内（`ok` 以外）。 */
export const VSR_MESSAGES: Record<Exclude<VsrState, "ok">, string> = {
	unsupported_language: "読唇は英語にだけ対応しています",
	low_quality:
		"口元が小さい、または横を向いている時間が長いため、読唇を行いませんでした",
	model_unavailable: "読唇のモデルが用意されていません",
};

export const VOICE_CONSENT_MESSAGE =
	"声の調子の解析には、発話と表情の両方の同意が必要です";
export const SPEECH_OUT_OF_SCOPE_MESSAGE =
	"発話の解析は、解析の対象に含まれていません";
export const VOICE_DISCLAIMER =
	"声の調子の分類であり、内面の感情を示すものではありません";
export const VSR_DISCLAIMER =
	"読唇は実験的な機能です。誤りを含みます。音声認識の文より低い精度であることを前提に、参考としてご覧ください。";
export const LOW_MOUTH_AUDIO_OVERLAP = "音声と口の動きが重なる時間が少なめです";
export const LOW_CONFIDENCE_THRESHOLD = 0.4;

export function isVsrState(value: unknown): value is VsrState {
	return (
		value === "ok" ||
		value === "unsupported_language" ||
		value === "low_quality" ||
		value === "model_unavailable"
	);
}
