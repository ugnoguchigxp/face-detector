import { CONSENT_POLICY } from "../../../shared/consent-policy";
import type { ConsentGrantInput } from "../../../shared/schemas/consent.schema";

export type GrantValidation =
	| { ok: true }
	| { ok: false; status: 409 | 422; code: string };

/**
 * 同意の付与の規則 2〜4（契約 §2）を検査する純粋な関数。DB には触れない。
 * 規則 1（1動画に1件）は、DB の確認と一意制約で守る。
 */
export function validateGrant(
	input: Pick<ConsentGrantInput, "policyVersion" | "scopes">,
	policyVersion: string,
): GrantValidation {
	if (input.policyVersion !== policyVersion) {
		return { ok: false, status: 422, code: "policy_version_mismatch" };
	}
	const scopes = new Set(input.scopes);
	// 付与できない項目（今回は external_api）を含んでいたら拒否する。
	const blocked = CONSENT_POLICY.scopes.some(
		(entry) => !entry.grantable && scopes.has(entry.scope),
	);
	if (blocked) {
		return { ok: false, status: 422, code: "external_api_unavailable" };
	}
	if (scopes.has("ethnicity") && !scopes.has("appearance")) {
		return { ok: false, status: 422, code: "ethnicity_requires_appearance" };
	}
	return { ok: true };
}
