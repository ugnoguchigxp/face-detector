import { describe, expect, it } from "vitest";
import { CONSENT_POLICY } from "../../../shared/consent-policy";
import { validateGrant } from "./validate-grant";

const version = CONSENT_POLICY.version;

describe("validateGrant", () => {
	it("accepts a valid input", () => {
		expect(
			validateGrant({ policyVersion: version, scopes: ["vitals"] }, version),
		).toEqual({ ok: true });
		expect(
			validateGrant(
				{ policyVersion: version, scopes: ["appearance", "ethnicity"] },
				version,
			),
		).toEqual({ ok: true });
	});

	it("rejects an outdated policy version", () => {
		expect(
			validateGrant({ policyVersion: "old", scopes: ["vitals"] }, version),
		).toEqual({ ok: false, status: 422, code: "policy_version_mismatch" });
	});

	it("rejects ethnicity without appearance", () => {
		expect(
			validateGrant(
				{ policyVersion: version, scopes: ["ethnicity", "vitals"] },
				version,
			),
		).toEqual({
			ok: false,
			status: 422,
			code: "ethnicity_requires_appearance",
		});
	});

	it("rejects external_api", () => {
		expect(
			validateGrant(
				{ policyVersion: version, scopes: ["vitals", "external_api"] },
				version,
			),
		).toEqual({ ok: false, status: 422, code: "external_api_unavailable" });
	});
});
