import { VIDEO_MEDIA_TYPES } from "@shared/schemas/video.schema";
import { ApiStatusError } from "../../data";

// 送る前の検査と、エラーコード → 日本語（純粋な関数）。

/** 動画の上限（サーバーの既定値と同じ 500MB）。 */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

export type UploadErrorCode =
	| "too_large"
	| "unsupported_type"
	| "not_a_video"
	| "too_long"
	| "job_running"
	| "empty_file";

const MESSAGES: Record<UploadErrorCode, string> = {
	too_large: "ファイルが大きすぎます。500MB 以内の動画を選んでください。",
	unsupported_type:
		"対応していない形式です。mp4、mov、webm の動画を選んでください。",
	not_a_video:
		"動画として読み取れませんでした。ファイルが壊れていないか確かめてください。",
	too_long: "動画が長すぎます。短い動画に分けてからもう一度お試しください。",
	job_running: "解析を停止しています。少し待ってからもう一度お試しください。",
	empty_file: "ファイルが空です。別の動画を選んでください。",
};

export const GENERIC_ERROR_MESSAGE =
	"処理に失敗しました。時間をおいてもう一度お試しください。";

const NETWORK_ERROR_MESSAGE =
	"通信に失敗しました。接続を確かめてもう一度お試しください。";

function isErrorCode(value: string): value is UploadErrorCode {
	return Object.hasOwn(MESSAGES, value);
}

/** 送る前の検査。問題がなければ null。 */
export function validateVideoFile(
	file: Pick<File, "type" | "size">,
): UploadErrorCode | null {
	if (!(VIDEO_MEDIA_TYPES as readonly string[]).includes(file.type)) {
		return "unsupported_type";
	}
	if (file.size <= 0) return "empty_file";
	if (file.size > MAX_VIDEO_BYTES) return "too_large";
	return null;
}

export function uploadErrorText(code: UploadErrorCode): string {
	return MESSAGES[code];
}

/** サーバーや通信の失敗を、利用者向けの日本語にする。 */
export function describeApiError(error: unknown): string {
	if (error instanceof ApiStatusError) {
		if (isErrorCode(error.message)) return MESSAGES[error.message];
		if (error.status === 413) return MESSAGES.too_large;
		if (error.status === 415) return MESSAGES.unsupported_type;
		return GENERIC_ERROR_MESSAGE;
	}
	if (error instanceof TypeError) return NETWORK_ERROR_MESSAGE;
	return GENERIC_ERROR_MESSAGE;
}
