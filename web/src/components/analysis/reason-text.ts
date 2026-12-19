// 理由コード（契約 §6）を日本語の案内にする。

import type { ReasonCode } from "@shared/schemas/stage-result.schema";

export const REASON_TEXT: Record<ReasonCode, string> = {
	scope_missing:
		"この項目の解析に必要な同意が得られていないため、実行しませんでした。",
	dependency_failed: "前提となる段階が完了しなかったため、実行しませんでした。",
	no_face: "動画から顔を確認できなかったため、結果を出せませんでした。",
	subject_ambiguous:
		"対象の人物を一人に絞れなかったため、結果を出せませんでした。",
	no_audio: "動画に音声がないため、結果を出せませんでした。",
	no_speech: "話している声を確認できなかったため、結果を出せませんでした。",
	too_short: "動画の長さが足りないため、結果を出せませんでした。",
	low_quality:
		"映像や音声の品質が足りないため、信頼できる結果を出せませんでした。",
	unsupported_language:
		"対応していない言語のように見えるため、結果を出せませんでした。",
	model_unavailable:
		"必要なモデルを利用できなかったため、実行できませんでした。",
	crashed: "処理が途中で止まりました。時間をおいて、もう一度お試しください。",
	timeout: "処理に時間がかかりすぎたため、中断しました。",
	invalid_result:
		"処理結果の形式が正しくなかったため、結果を使えませんでした。",
	canceled: "解析が取り消されたため、この段階は完了していません。",
};

/** 理由コードの説明。未知のコードや null には、一般的な案内を返す。 */
export function reasonText(reason: ReasonCode | null): string {
	if (reason === null) return "理由は記録されていません。";
	return REASON_TEXT[reason] ?? "理由は記録されていません。";
}
