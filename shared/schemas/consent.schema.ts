import { z } from "zod";

// 同意項目（契約 §2）。並び順が保存時の正規の順になる。
export const SCOPES = [
	"vitals",
	"appearance",
	"ethnicity",
	"expression",
	"speech",
	"faceparts",
	"external_api",
] as const;
export const scopeSchema = z.enum(SCOPES);
export type Scope = z.infer<typeof scopeSchema>;

export const consentMethodSchema = z.enum([
	"self",
	"written",
	"verbal_recorded",
]);
export type ConsentMethod = z.infer<typeof consentMethodSchema>;

export const subjectHintSchema = z.object({
	t: z.number().min(0),
	x: z.number().min(0).max(1),
	y: z.number().min(0).max(1),
});
export type SubjectHint = z.infer<typeof subjectHintSchema>;

export const consentGrantInputSchema = z.object({
	policyVersion: z.string().min(1),
	scopes: z.array(scopeSchema).min(1),
	method: consentMethodSchema,
	attestedByOwner: z.literal(true),
	subjectName: z.string().trim().max(100).optional(),
	subjectHint: subjectHintSchema.optional(),
});
export type ConsentGrantInput = z.infer<typeof consentGrantInputSchema>;

export const consentSchema = z.object({
	id: z.string(),
	videoId: z.string(),
	policyVersion: z.string(),
	scopes: z.array(scopeSchema),
	method: consentMethodSchema,
	subjectName: z.string().nullable(),
	subjectHint: subjectHintSchema.nullable(),
	hasEvidence: z.boolean(),
	grantedAt: z.string(),
});
export type Consent = z.infer<typeof consentSchema>;

export const consentPolicySchema = z.object({
	version: z.string(),
	title: z.string(),
	body: z.array(z.string()),
	scopes: z.array(
		z.object({
			scope: scopeSchema,
			title: z.string(),
			description: z.string(),
			requires: z.array(scopeSchema),
			grantable: z.boolean(),
		}),
	),
});
export type ConsentPolicy = z.infer<typeof consentPolicySchema>;

export const consentResponseSchema = z.object({ consent: consentSchema });

/** 重複を除き、SCOPES の順に並べ替える。 */
export function normalizeScopes(scopes: readonly Scope[]): Scope[] {
	const set = new Set(scopes);
	return SCOPES.filter((scope) => set.has(scope));
}
