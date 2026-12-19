import { ERASURE_NOTICE } from "@shared/consent-policy";
import type { ConsentMethod } from "@shared/schemas/consent.schema";
import { ApiStatusError } from "../../data";

// 取得方法の日本語名と、サーバーのエラーの日本語化。同意の文面・項目の説明は
// shared/consent-policy.ts にあり、ここには書き写さない。

export const METHOD_ORDER: readonly ConsentMethod[] = [
	"self",
	"written",
	"verbal_recorded",
];

export const METHOD_LABELS: Record<ConsentMethod, string> = {
	self: "本人が操作",
	written: "書面",
	verbal_recorded: "動画内の口頭同意",
};

export const METHOD_DESCRIPTIONS: Record<ConsentMethod, string> = {
	self: "映っている本人が、この画面で同意の操作をします。",
	written: "同意書など、書面で同意を得ています。",
	verbal_recorded: "同意の言葉が、この動画の中に録音されています。",
};

export const WRITTEN_EVIDENCE_NOTICE =
	"登録後に証拠のファイルを追加してください。追加するまで解析は開始できません。";

export const SUBJECT_PICKER_NOTICE =
	"本人だけが映る動画を使い、解析したい区間の顔を指定してください。";

export const SCOPE_CHANGE_NOTICE =
	"項目を変更するには、いったん撤回して動画を登録し直してください。";

export const WITHDRAW_WARNING = `同意を撤回すると、${ERASURE_NOTICE}元に戻せません。`;

export function methodLabel(method: ConsentMethod): string {
	return METHOD_LABELS[method];
}

const NETWORK_MESSAGE =
	"通信に失敗しました。時間をおいて、もう一度お試しください。";

// 422 は理由を表す英語のコードが入る想定だが、契約に名前が無いので語で判別する。
function unprocessableMessage(code: string): string {
	const lower = code.toLowerCase();
	if (lower.includes("policy")) {
		return "同意の文面が更新されています。画面を読み込み直してから、もう一度お試しください。";
	}
	if (lower.includes("ethnicity") || lower.includes("appearance")) {
		return "「人種の推定」を選ぶには、「外見」への同意も必要です。";
	}
	if (lower.includes("external")) {
		return "「外部への送信」は今回の版では選べません。";
	}
	return "選んだ内容が同意の規則に合いません。項目を確認してください。";
}

const CODE_MESSAGES: Record<string, string> = {
	consent_exists: "この動画には、すでに同意が登録されています。",
	no_consent: "この動画には、まだ同意が登録されていません。",
	job_running:
		"解析が実行中のため、今は操作できません。解析の完了または中止を待ってください。",
	too_large: "ファイルが大きすぎます。10MB 以内のファイルを選んでください。",
	unsupported_type:
		"この種類のファイルは追加できません。PDF・JPEG・PNG を選んでください。",
};

/** 同意まわりの失敗を、利用者に見せる日本語にする。 */
export function consentErrorMessage(error: unknown): string {
	if (!(error instanceof ApiStatusError)) return NETWORK_MESSAGE;
	const byCode = CODE_MESSAGES[error.message];
	if (byCode) return byCode;
	switch (error.status) {
		case 404:
			return "動画が見つかりません。";
		case 413:
			return CODE_MESSAGES.too_large;
		case 415:
			return CODE_MESSAGES.unsupported_type;
		case 422:
			return unprocessableMessage(error.message);
		default:
			return `処理に失敗しました（エラー ${error.status}）。時間をおいて、もう一度お試しください。`;
	}
}
