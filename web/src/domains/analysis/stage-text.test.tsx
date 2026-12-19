import { CONSENT_POLICY } from "@shared/consent-policy";
import { reasonCodeSchema } from "@shared/schemas/stage-result.schema";
import { STAGES } from "@shared/schemas/stages";
import { describe, expect, it } from "vitest";
import { ApiStatusError } from "../../data";
import {
	formatDateTime,
	JOB_ERROR_TEXT,
	jobErrorText,
	REASON_TEXT,
	reasonText,
	START_ERROR_TEXT,
	scopeTitle,
	stageLabel,
	startErrorText,
} from "./stage-text";

describe("stage-text", () => {
	it("has a Japanese label for every stage and reason code", () => {
		for (const stage of STAGES) expect(stageLabel(stage)).not.toBe("");
		for (const code of reasonCodeSchema.options) {
			expect(REASON_TEXT[code], code).toBeTruthy();
			expect(reasonText(code)).toBe(REASON_TEXT[code]);
		}
		expect(Object.keys(REASON_TEXT).sort()).toEqual(
			[...reasonCodeSchema.options].sort(),
		);
		expect(reasonText(null)).toBeNull();
	});

	it("explains job errors, with a fallback for unknown codes", () => {
		expect(jobErrorText("worker_lost")).toBe(
			"解析プログラムとの接続が切れました",
		);
		expect(jobErrorText("prepare_failed")).toBe("前処理に失敗しました");
		expect(jobErrorText("runner_stopped")).toBe(
			"解析プログラムが停止されました",
		);
		expect(jobErrorText("single_speaker_confirmation_required")).toBe(
			"対象者以外の声が入っていないことを確認し、もう一度解析を開始してください",
		);
		expect(Object.keys(JOB_ERROR_TEXT).sort()).toEqual([
			"prepare_failed",
			"runner_stopped",
			"single_speaker_confirmation_required",
			"worker_lost",
		]);
		expect(jobErrorText("something_else")).toBe("解析中に問題が起きました");
		expect(jobErrorText(null)).toBe("解析中に問題が起きました");
	});

	it("explains every start error code", () => {
		for (const code of Object.keys(START_ERROR_TEXT)) {
			expect(startErrorText(new ApiStatusError(409, code))).toBe(
				START_ERROR_TEXT[code],
			);
		}
		expect(Object.keys(START_ERROR_TEXT).sort()).toEqual([
			"evidence_required",
			"job_active",
			"no_consent",
			"scope_not_consented",
			"single_speaker_confirmation_required",
		]);
		const generic = startErrorText(new ApiStatusError(500, "boom"));
		expect(generic).toContain("解析を開始できませんでした");
		expect(startErrorText(new Error("network"))).toBe(generic);
	});

	it("looks up scope titles and formats dates", () => {
		expect(scopeTitle("vitals")).toBe(
			CONSENT_POLICY.scopes.find((s) => s.scope === "vitals")?.title,
		);
		expect(scopeTitle("unknown" as never)).toBe("unknown");
		expect(formatDateTime("not a date")).toBe("not a date");
		expect(formatDateTime("2026-12-16T00:00:00.000Z")).toMatch(/2026/);
	});
});
