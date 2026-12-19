import { z } from "zod";

// 所見レポート（契約 §6）。

export const reportSchema = z.object({
	version: z.literal(1),
	generatedAt: z.string(),
	findings: z.array(
		z.object({
			id: z.string(),
			title: z.string(),
			statement: z.string(),
			confidence: z.number().min(0).max(1),
			evidence: z
				.array(
					z.object({
						source: z.string(),
						text: z.string(),
						t0: z.number().nullable(),
						t1: z.number().nullable(),
					}),
				)
				.min(1),
		}),
	),
	scene: z
		.object({
			clothing: z.string(),
			environment: z.string(),
			lighting: z.string(),
			camera: z.string(),
		})
		.nullable(),
	narrative: z.string().nullable(),
	disclaimer: z.string(),
});
export type Report = z.infer<typeof reportSchema>;
