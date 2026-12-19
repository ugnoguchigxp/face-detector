import { describe, expect, it } from "vitest";
import { ApiStatusError } from "../../data";
import { consentErrorMessage, methodLabel } from "./consent-text";

describe("methodLabel", () => {
	it("names the three methods", () => {
		expect(methodLabel("self")).toBe("本人が操作");
		expect(methodLabel("written")).toBe("書面");
		expect(methodLabel("verbal_recorded")).toBe("動画内の口頭同意");
	});
});

describe("consentErrorMessage", () => {
	it.each([
		[409, "consent_exists", "すでに同意が登録"],
		[409, "no_consent", "まだ同意が登録されていません"],
		[409, "job_running", "解析が実行中"],
		[413, "too_large", "10MB 以内"],
		[415, "unsupported_type", "PDF・JPEG・PNG"],
		[404, "Not found", "動画が見つかりません"],
		[422, "policy_version_mismatch", "文面が更新"],
		[422, "ethnicity_requires_appearance", "「外見」への同意も必要"],
		[422, "external_api_not_grantable", "選べません"],
		[422, "invalid_scopes", "規則に合いません"],
		[500, "boom", "エラー 500"],
	])("translates %i %s", (status, message, expected) => {
		expect(consentErrorMessage(new ApiStatusError(status, message))).toContain(
			expected,
		);
	});

	it("translates a 413 or 415 without a code", () => {
		expect(consentErrorMessage(new ApiStatusError(413, "x"))).toContain("10MB");
		expect(consentErrorMessage(new ApiStatusError(415, "x"))).toContain("PDF");
	});

	it("explains other failures as a communication problem", () => {
		expect(consentErrorMessage(new TypeError("Failed to fetch"))).toContain(
			"通信に失敗",
		);
	});
});
