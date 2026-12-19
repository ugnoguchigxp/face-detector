import { CONSENT_POLICY } from "@shared/consent-policy";
import { describe, expect, it } from "vitest";
import {
	buildGrantInput,
	canSubmit,
	EVIDENCE_MAX_BYTES,
	isScopeSelectable,
	toggleScope,
	validateEvidenceFile,
} from "./consent-form-rules";

const entry = (scope: string) => {
	const found = CONSENT_POLICY.scopes.find((e) => e.scope === scope);
	if (!found) throw new Error(scope);
	return found;
};

describe("scope selection", () => {
	it("cannot select ethnicity without appearance, or external_api at all", () => {
		expect(isScopeSelectable(entry("ethnicity"), [])).toBe(false);
		expect(isScopeSelectable(entry("ethnicity"), ["appearance"])).toBe(true);
		expect(isScopeSelectable(entry("external_api"), ["vitals"])).toBe(false);
		expect(isScopeSelectable(entry("vitals"), [])).toBe(true);
	});

	it("ignores a toggle of a scope that cannot be selected", () => {
		expect(toggleScope(CONSENT_POLICY, ["vitals"], "ethnicity")).toEqual([
			"vitals",
		]);
		expect(toggleScope(CONSENT_POLICY, [], "external_api")).toEqual([]);
	});

	it("ignores a toggle of a scope the policy does not list", () => {
		const policy = { ...CONSENT_POLICY, scopes: [] };
		expect(toggleScope(policy, ["vitals"], "speech")).toEqual(["vitals"]);
	});

	it("keeps the canonical order when adding", () => {
		let scopes = toggleScope(CONSENT_POLICY, [], "speech");
		scopes = toggleScope(CONSENT_POLICY, scopes, "appearance");
		scopes = toggleScope(CONSENT_POLICY, scopes, "ethnicity");
		expect(scopes).toEqual(["appearance", "ethnicity", "speech"]);
	});

	it("removes ethnicity together with appearance", () => {
		expect(
			toggleScope(
				CONSENT_POLICY,
				["appearance", "ethnicity", "speech"],
				"appearance",
			),
		).toEqual(["speech"]);
		expect(
			toggleScope(CONSENT_POLICY, ["appearance", "ethnicity"], "ethnicity"),
		).toEqual(["appearance"]);
	});
});

describe("submission", () => {
	it("needs a scope, the attestation and no pending request", () => {
		expect(canSubmit({ scopes: [], attested: true, pending: false })).toBe(
			false,
		);
		expect(
			canSubmit({ scopes: ["vitals"], attested: false, pending: false }),
		).toBe(false);
		expect(
			canSubmit({ scopes: ["vitals"], attested: true, pending: true }),
		).toBe(false);
		expect(
			canSubmit({ scopes: ["vitals"], attested: true, pending: false }),
		).toBe(true);
	});

	it("builds the contract input without empty optional fields", () => {
		expect(
			buildGrantInput({
				policyVersion: CONSENT_POLICY.version,
				scopes: ["speech", "vitals"],
				method: "self",
				subjectName: "  ",
				subjectHint: null,
			}),
		).toEqual({
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals", "speech"],
			method: "self",
			attestedByOwner: true,
		});
	});

	it("includes the trimmed name and the subject hint", () => {
		expect(
			buildGrantInput({
				policyVersion: "v",
				scopes: ["vitals"],
				method: "written",
				subjectName: " 山田 ",
				subjectHint: { t: 1.5, x: 0.2, y: 0.4 },
			}),
		).toEqual({
			policyVersion: "v",
			scopes: ["vitals"],
			method: "written",
			attestedByOwner: true,
			subjectName: "山田",
			subjectHint: { t: 1.5, x: 0.2, y: 0.4 },
		});
	});
});

describe("evidence file validation", () => {
	it("accepts PDF, JPEG and PNG up to 10MB", () => {
		for (const type of ["application/pdf", "image/jpeg", "image/png"]) {
			expect(
				validateEvidenceFile({ type, size: EVIDENCE_MAX_BYTES }),
			).toBeNull();
		}
	});

	it("rejects other types, empty files and files over 10MB", () => {
		expect(validateEvidenceFile({ type: "image/gif", size: 10 })).toContain(
			"PDF・JPEG・PNG",
		);
		expect(validateEvidenceFile({ type: "image/png", size: 0 })).toContain(
			"空",
		);
		expect(
			validateEvidenceFile({ type: "image/png", size: EVIDENCE_MAX_BYTES + 1 }),
		).toContain("10MB");
	});
});
