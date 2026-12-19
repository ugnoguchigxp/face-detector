// 録画の状態遷移と、形式・エラーの判定（純粋な関数）。

/** 録画の上限（秒）。 */
export const MAX_RECORD_SECONDS = 10 * 60;

export type RecordFailure = "denied" | "not_found" | "unsupported" | "failed";

export type RecordState =
	| { phase: "idle" }
	| { phase: "requesting" }
	| { phase: "ready" }
	| { phase: "recording"; elapsedSec: number }
	| {
			phase: "review";
			durationSec: number;
			autoStopped: boolean;
			uploadError: string | null;
	  }
	| { phase: "uploading"; durationSec: number; autoStopped: boolean }
	| { phase: "done" }
	| { phase: "error"; reason: RecordFailure };

export type RecordEvent =
	| { type: "request" }
	| { type: "granted" }
	| { type: "failed"; reason: RecordFailure }
	| { type: "close" }
	| { type: "start" }
	| { type: "tick"; elapsedSec: number }
	| { type: "stopped"; durationSec: number; autoStopped: boolean }
	| { type: "retake" }
	| { type: "submit" }
	| { type: "uploaded" }
	| { type: "uploadFailed"; message: string }
	| { type: "reset" };

export const initialRecordState: RecordState = { phase: "idle" };

export function recordReducer(
	state: RecordState,
	event: RecordEvent,
): RecordState {
	switch (event.type) {
		case "request":
			return state.phase === "idle" || state.phase === "error"
				? { phase: "requesting" }
				: state;
		case "granted":
			return state.phase === "requesting" ? { phase: "ready" } : state;
		case "failed":
			return state.phase === "requesting" ||
				state.phase === "ready" ||
				state.phase === "recording"
				? { phase: "error", reason: event.reason }
				: state;
		case "close":
			return state.phase === "ready" ? { phase: "idle" } : state;
		case "start":
			return state.phase === "ready"
				? { phase: "recording", elapsedSec: 0 }
				: state;
		case "tick":
			return state.phase === "recording"
				? { phase: "recording", elapsedSec: event.elapsedSec }
				: state;
		case "stopped":
			return state.phase === "recording"
				? {
						phase: "review",
						durationSec: event.durationSec,
						autoStopped: event.autoStopped,
						uploadError: null,
					}
				: state;
		case "retake":
			return state.phase === "review" ? { phase: "requesting" } : state;
		case "submit":
			return state.phase === "review"
				? {
						phase: "uploading",
						durationSec: state.durationSec,
						autoStopped: state.autoStopped,
					}
				: state;
		case "uploaded":
			return state.phase === "uploading" ? { phase: "done" } : state;
		case "uploadFailed":
			return state.phase === "uploading"
				? {
						phase: "review",
						durationSec: state.durationSec,
						autoStopped: state.autoStopped,
						uploadError: event.message,
					}
				: state;
		case "reset":
			return state.phase === "done" ? { phase: "idle" } : state;
	}
}

/** 録画の上限に達していれば true（呼び出し側が停止を指示する）。 */
export function shouldAutoStop(state: RecordState): boolean {
	return state.phase === "recording" && state.elapsedSec >= MAX_RECORD_SECONDS;
}

/** getUserMedia の失敗を分類する。 */
export function classifyMediaError(error: unknown): RecordFailure {
	const name =
		error && typeof error === "object" && "name" in error
			? String((error as { name: unknown }).name)
			: "";
	if (name === "NotAllowedError" || name === "SecurityError") return "denied";
	if (name === "NotFoundError" || name === "OverconstrainedError") {
		return "not_found";
	}
	return "failed";
}

export const RECORD_FAILURE_MESSAGES: Record<RecordFailure, string> = {
	denied:
		"カメラとマイクの使用が許可されていません。ブラウザのアドレス欄の許可の設定を変えてから、もう一度お試しください。",
	not_found:
		"カメラまたはマイクが見つかりません。接続を確かめてから、もう一度お試しください。",
	unsupported:
		"このブラウザは録画に対応していません。ファイルのアップロードをお使いください。",
	failed: "録画に失敗しました。もう一度お試しください。",
};

export type RecordFormat = {
	/** MediaRecorder に渡す形式。 */
	mimeType: string;
	/** 送るときの Content-Type。 */
	contentType: "video/mp4" | "video/webm";
	extension: "mp4" | "webm";
};

const RECORD_FORMATS: RecordFormat[] = [
	{ mimeType: "video/mp4", contentType: "video/mp4", extension: "mp4" },
	{
		mimeType: "video/webm;codecs=vp9,opus",
		contentType: "video/webm",
		extension: "webm",
	},
	{ mimeType: "video/webm", contentType: "video/webm", extension: "webm" },
];

/** 対応している最初の形式（mp4 → webm vp9 → webm）。無ければ null。 */
export function pickRecordFormat(
	isSupported: (mimeType: string) => boolean,
): RecordFormat | null {
	return RECORD_FORMATS.find((format) => isSupported(format.mimeType)) ?? null;
}
