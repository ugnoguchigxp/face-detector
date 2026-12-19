import { describe, expect, it } from "vitest";
import { ApiStatusError } from "../../data";
import {
	formatDateTime,
	formatDuration,
	formatResolution,
	formatSizeMb,
	recordingFileName,
} from "./format";
import {
	classifyMediaError,
	initialRecordState,
	MAX_RECORD_SECONDS,
	pickRecordFormat,
	type RecordEvent,
	type RecordState,
	recordReducer,
	shouldAutoStop,
} from "./record-state";
import {
	describeApiError,
	GENERIC_ERROR_MESSAGE,
	MAX_VIDEO_BYTES,
	uploadErrorText,
	validateVideoFile,
} from "./upload-rules";

describe("format", () => {
	it("formats durations as m:ss", () => {
		expect(formatDuration(0)).toBe("0:00");
		expect(formatDuration(65.9)).toBe("1:05");
		expect(formatDuration(600)).toBe("10:00");
		expect(formatDuration(-3)).toBe("0:00");
		expect(formatDuration(Number.NaN)).toBe("0:00");
	});

	it("formats sizes in MB", () => {
		expect(formatSizeMb(1024 * 1024 * 12.34)).toBe("12.3 MB");
		expect(formatSizeMb(-1)).toBe("0.0 MB");
	});

	it("formats dates in local time and rejects bad input", () => {
		expect(formatDateTime(new Date(2026, 11, 5, 9, 7).toISOString())).toBe(
			"2026/12/05 09:07",
		);
		expect(formatDateTime("not a date")).toBe("—");
	});

	it("formats resolution and recording names", () => {
		expect(formatResolution(1280, 720)).toBe("1280×720");
		expect(formatResolution(0, 720)).toBe("—");
		expect(recordingFileName(new Date(2026, 0, 2, 3, 4, 5), "webm")).toBe(
			"recording-20260102-030405.webm",
		);
	});
});

describe("upload rules", () => {
	const file = (type: string, size: number) => ({ type, size });

	it("accepts supported types within the limit", () => {
		expect(validateVideoFile(file("video/mp4", 10))).toBeNull();
		expect(validateVideoFile(file("video/quicktime", 10))).toBeNull();
		expect(validateVideoFile(file("video/webm", MAX_VIDEO_BYTES))).toBeNull();
	});

	it("rejects other types, empty and oversized files", () => {
		expect(validateVideoFile(file("image/png", 10))).toBe("unsupported_type");
		expect(validateVideoFile(file("", 10))).toBe("unsupported_type");
		expect(validateVideoFile(file("video/mp4", 0))).toBe("empty_file");
		expect(validateVideoFile(file("video/mp4", MAX_VIDEO_BYTES + 1))).toBe(
			"too_large",
		);
	});

	it("explains server error codes in Japanese", () => {
		for (const code of [
			"too_large",
			"unsupported_type",
			"not_a_video",
			"too_long",
			"job_running",
		] as const) {
			expect(describeApiError(new ApiStatusError(422, code))).toBe(
				uploadErrorText(code),
			);
		}
		expect(describeApiError(new ApiStatusError(409, "job_running"))).toBe(
			"解析を停止しています。少し待ってからもう一度お試しください。",
		);
	});

	it("falls back by status, network and unknown errors", () => {
		expect(describeApiError(new ApiStatusError(413, "x"))).toBe(
			uploadErrorText("too_large"),
		);
		expect(describeApiError(new ApiStatusError(415, "x"))).toBe(
			uploadErrorText("unsupported_type"),
		);
		expect(describeApiError(new ApiStatusError(500, "x"))).toBe(
			GENERIC_ERROR_MESSAGE,
		);
		expect(describeApiError(new TypeError("fail"))).toContain("通信");
		expect(describeApiError("boom")).toBe(GENERIC_ERROR_MESSAGE);
	});
});

describe("record state", () => {
	const run = (events: RecordEvent[], from: RecordState = initialRecordState) =>
		events.reduce(recordReducer, from);

	it("walks the happy path", () => {
		let state = run([{ type: "request" }]);
		expect(state.phase).toBe("requesting");
		state = run([{ type: "granted" }], state);
		expect(state.phase).toBe("ready");
		state = run([{ type: "start" }, { type: "tick", elapsedSec: 3 }], state);
		expect(state).toEqual({ phase: "recording", elapsedSec: 3 });
		state = run(
			[{ type: "stopped", durationSec: 3, autoStopped: false }],
			state,
		);
		expect(state).toEqual({
			phase: "review",
			durationSec: 3,
			autoStopped: false,
			uploadError: null,
		});
		state = run([{ type: "submit" }], state);
		expect(state.phase).toBe("uploading");
		state = run([{ type: "uploaded" }], state);
		expect(state.phase).toBe("done");
		expect(run([{ type: "reset" }], state)).toEqual(initialRecordState);
	});

	it("handles denied, missing camera and retry", () => {
		const denied = run([
			{ type: "request" },
			{ type: "failed", reason: "denied" },
		]);
		expect(denied).toEqual({ phase: "error", reason: "denied" });
		expect(run([{ type: "request" }], denied).phase).toBe("requesting");
		expect(
			run([{ type: "request" }, { type: "failed", reason: "not_found" }]),
		).toEqual({ phase: "error", reason: "not_found" });
	});

	it("fails during recording and closes the camera", () => {
		const recording = run([
			{ type: "request" },
			{ type: "granted" },
			{ type: "start" },
		]);
		expect(run([{ type: "failed", reason: "failed" }], recording).phase).toBe(
			"error",
		);
		expect(
			run([{ type: "request" }, { type: "granted" }, { type: "close" }]),
		).toEqual(initialRecordState);
	});

	it("auto-stops at the limit and allows retake", () => {
		const atLimit = run([
			{ type: "request" },
			{ type: "granted" },
			{ type: "start" },
			{ type: "tick", elapsedSec: MAX_RECORD_SECONDS },
		]);
		expect(shouldAutoStop(atLimit)).toBe(true);
		expect(shouldAutoStop({ phase: "recording", elapsedSec: 599 })).toBe(false);
		expect(shouldAutoStop(initialRecordState)).toBe(false);
		const review = run(
			[
				{
					type: "stopped",
					durationSec: MAX_RECORD_SECONDS,
					autoStopped: true,
				},
			],
			atLimit,
		);
		expect(review).toMatchObject({ phase: "review", autoStopped: true });
		expect(run([{ type: "retake" }], review).phase).toBe("requesting");
	});

	it("returns to review with a message when the upload fails", () => {
		const uploading: RecordState = {
			phase: "uploading",
			durationSec: 5,
			autoStopped: false,
		};
		expect(run([{ type: "uploadFailed", message: "NG" }], uploading)).toEqual({
			phase: "review",
			durationSec: 5,
			autoStopped: false,
			uploadError: "NG",
		});
	});

	it("ignores events that do not fit the current phase", () => {
		const events: RecordEvent[] = [
			{ type: "granted" },
			{ type: "failed", reason: "failed" },
			{ type: "close" },
			{ type: "start" },
			{ type: "tick", elapsedSec: 1 },
			{ type: "stopped", durationSec: 1, autoStopped: false },
			{ type: "retake" },
			{ type: "submit" },
			{ type: "uploaded" },
			{ type: "uploadFailed", message: "x" },
			{ type: "reset" },
		];
		for (const event of events) {
			expect(recordReducer(initialRecordState, event)).toBe(initialRecordState);
		}
		const ready: RecordState = { phase: "ready" };
		expect(recordReducer(ready, { type: "request" })).toBe(ready);
	});

	it("classifies media errors", () => {
		expect(classifyMediaError({ name: "NotAllowedError" })).toBe("denied");
		expect(classifyMediaError({ name: "SecurityError" })).toBe("denied");
		expect(classifyMediaError({ name: "NotFoundError" })).toBe("not_found");
		expect(classifyMediaError({ name: "OverconstrainedError" })).toBe(
			"not_found",
		);
		expect(classifyMediaError({ name: "AbortError" })).toBe("failed");
		expect(classifyMediaError(null)).toBe("failed");
	});

	it("picks the first supported recording format", () => {
		expect(pickRecordFormat(() => true)).toMatchObject({
			mimeType: "video/mp4",
			contentType: "video/mp4",
			extension: "mp4",
		});
		expect(pickRecordFormat((type) => type.startsWith("video/webm"))).toEqual({
			mimeType: "video/webm;codecs=vp9,opus",
			contentType: "video/webm",
			extension: "webm",
		});
		expect(pickRecordFormat((type) => type === "video/webm")).toMatchObject({
			mimeType: "video/webm",
		});
		expect(pickRecordFormat(() => false)).toBeNull();
	});
});
