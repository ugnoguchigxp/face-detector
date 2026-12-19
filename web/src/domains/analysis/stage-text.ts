import { CONSENT_POLICY } from "@shared/consent-policy";
import type { Scope } from "@shared/schemas/consent.schema";
import type { JobStage, JobStatus } from "@shared/schemas/job.schema";
import type { ReasonCode } from "@shared/schemas/stage-result.schema";
import { STAGE_DEFINITIONS, type StageName } from "@shared/schemas/stages";
import { ApiStatusError } from "../../data";

/** 段階の日本語名。 */
export function stageLabel(stage: StageName): string {
	return STAGE_DEFINITIONS[stage].label;
}

export const STAGE_STATUS_TEXT: Record<JobStage["status"], string> = {
	pending: "待機中",
	running: "実行中",
	ok: "完了",
	skipped: "実行されませんでした",
	failed: "失敗",
};

export const JOB_STATUS_TEXT: Record<JobStatus, string> = {
	queued: "待機中",
	running: "実行中",
	succeeded: "完了",
	failed: "失敗",
	canceled: "中止",
};

/** 段階の結果の理由コード → 日本語（「〜ため」の形）。 */
export const REASON_TEXT: Record<ReasonCode, string> = {
	scope_missing: "この項目への同意が無いため",
	dependency_failed: "前提となる処理が完了しなかったため",
	no_face: "顔が見つからなかったため",
	subject_ambiguous: "解析する人物を特定できなかったため",
	no_audio: "音声が無いため",
	no_speech: "発話が見つからなかったため",
	too_short: "動画が短すぎるため",
	low_quality: "映像や音声の品質が足りないため",
	unsupported_language: "対応していない言語のため",
	model_unavailable: "必要なモデルが用意されていないため",
	crashed: "処理が異常終了したため",
	timeout: "制限時間を超えたため",
	invalid_result: "結果の形式が正しくなかったため",
	canceled: "中止されたため",
};

export function reasonText(reason: ReasonCode | null): string | null {
	return reason ? REASON_TEXT[reason] : null;
}

/** ジョブ全体の `error`（機械向けのコード）→ 日本語。 */
export const JOB_ERROR_TEXT: Record<string, string> = {
	single_speaker_confirmation_required:
		"対象者以外の声が入っていないことを確認し、もう一度解析を開始してください",
	worker_lost: "解析プログラムとの接続が切れました",
	prepare_failed: "前処理に失敗しました",
	runner_stopped: "解析プログラムが停止されました",
};

export function jobErrorText(error: string | null): string {
	return (error && JOB_ERROR_TEXT[error]) || "解析中に問題が起きました";
}

/** 開始の失敗（409・422 のコード）→ 日本語。 */
export const START_ERROR_TEXT: Record<string, string> = {
	job_active:
		"この動画では、すでに解析が待機中か実行中です。終わってからもう一度開始してください。",
	no_consent:
		"この動画の同意が記録されていません。先に同意を記録してください。",
	evidence_required:
		"書面の同意の証拠ファイルを追加すると、解析を開始できます。",
	single_speaker_confirmation_required:
		"対象者以外の声が入っていないことを確認してください。",
	scope_not_consented:
		"同意されていない項目が含まれています。項目を選び直してください。",
};

export function startErrorText(error: Error): string {
	if (error instanceof ApiStatusError && START_ERROR_TEXT[error.message]) {
		return START_ERROR_TEXT[error.message];
	}
	return "解析を開始できませんでした。時間をおいてもう一度お試しください。";
}

export function scopeTitle(scope: Scope): string {
	return (
		CONSENT_POLICY.scopes.find((entry) => entry.scope === scope)?.title ?? scope
	);
}

/** 日時（ISO 8601）を画面用の日本語表記にする。 */
export function formatDateTime(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString("ja-JP", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}
