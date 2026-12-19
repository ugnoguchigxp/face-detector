import {
	type ConsentGrantInput,
	type ConsentMethod,
	type ConsentPolicy,
	normalizeScopes,
	type Scope,
	type SubjectHint,
} from "@shared/schemas/consent.schema";

// フォームの規則（純粋な関数）。サーバー（A2）も同じ規則を検査する。

export type PolicyScope = ConsentPolicy["scopes"][number];

export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_TYPES: readonly string[] = [
	"application/pdf",
	"image/jpeg",
	"image/png",
];

/** 選べる状態か。付与できない項目と、前提の項目が未選択の項目は選べない。 */
export function isScopeSelectable(
	entry: PolicyScope,
	selected: readonly Scope[],
): boolean {
	return entry.grantable && entry.requires.every((r) => selected.includes(r));
}

function removeWithDependents(
	policy: ConsentPolicy,
	selected: readonly Scope[],
	scope: Scope,
): Scope[] {
	const removed = new Set<Scope>([scope]);
	let changed = true;
	while (changed) {
		changed = false;
		for (const entry of policy.scopes) {
			if (
				!removed.has(entry.scope) &&
				entry.requires.some((r) => removed.has(r))
			) {
				removed.add(entry.scope);
				changed = true;
			}
		}
	}
	return selected.filter((s) => !removed.has(s));
}

/** 項目の選択を切り替える。選べない項目は変えない。外した項目に依存する項目も外す。 */
export function toggleScope(
	policy: ConsentPolicy,
	selected: readonly Scope[],
	scope: Scope,
): Scope[] {
	if (selected.includes(scope)) {
		return removeWithDependents(policy, selected, scope);
	}
	const entry = policy.scopes.find((e) => e.scope === scope);
	if (!entry || !isScopeSelectable(entry, selected)) return [...selected];
	return normalizeScopes([...selected, scope]);
}

export function canSubmit(input: {
	scopes: readonly Scope[];
	attested: boolean;
	pending: boolean;
}): boolean {
	return input.scopes.length > 0 && input.attested && !input.pending;
}

export function buildGrantInput(input: {
	policyVersion: string;
	scopes: readonly Scope[];
	method: ConsentMethod;
	subjectName: string;
	subjectHint: SubjectHint | null;
}): ConsentGrantInput {
	const name = input.subjectName.trim();
	return {
		policyVersion: input.policyVersion,
		scopes: normalizeScopes(input.scopes),
		method: input.method,
		attestedByOwner: true,
		...(name ? { subjectName: name } : {}),
		...(input.subjectHint ? { subjectHint: input.subjectHint } : {}),
	};
}

/** 証拠ファイルを送る前の検査。問題があれば日本語の文を返す。 */
export function validateEvidenceFile(file: {
	type: string;
	size: number;
}): string | null {
	if (!EVIDENCE_TYPES.includes(file.type)) {
		return "PDF・JPEG・PNG のファイルを選んでください。";
	}
	if (file.size <= 0) return "空のファイルは追加できません。";
	if (file.size > EVIDENCE_MAX_BYTES) {
		return "ファイルが大きすぎます。10MB 以内のファイルを選んでください。";
	}
	return null;
}
