import { REASON_CODES } from "@shared/schemas/stage-result.schema";
import { describe, expect, it } from "vitest";
import { REASON_TEXT, reasonText } from "./reason-text";

describe("reasonText", () => {
	it("covers every reason code with Japanese text", () => {
		expect(Object.keys(REASON_TEXT).sort()).toEqual([...REASON_CODES].sort());
		for (const code of REASON_CODES) {
			const text = reasonText(code);
			expect(text).toMatch(/[ぁ-んァ-ヶ一-龠]/);
			expect(text).not.toBe(reasonText(null));
		}
	});

	it("has a fallback for no reason or an unknown code", () => {
		expect(reasonText(null)).toBe("理由は記録されていません。");
		expect(reasonText("new_code" as never)).toBe("理由は記録されていません。");
	});

	it("does not use assertive wording", () => {
		for (const code of REASON_CODES) {
			expect(reasonText(code)).not.toMatch(/診断|異常|疑い/);
		}
	});
});
