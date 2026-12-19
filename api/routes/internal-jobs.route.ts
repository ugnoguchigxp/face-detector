import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import type { z } from "zod";
import {
	claimInputSchema,
	type claimResponseSchema,
	completeInputSchema,
	heartbeatInputSchema,
	type heartbeatResponseSchema,
	stageResultInputSchema,
} from "../../shared/schemas/job.schema";
import { stageResultSchema } from "../../shared/schemas/stage-result.schema";
import { stageNameSchema } from "../../shared/schemas/stages";
import { HttpError } from "../app/http-error";
import type { AnalysisService } from "../modules/analysis/types";

type InternalJobsRouteDeps = { analysis: AnalysisService };

/** 契約 §8 の 18〜21 番（ランナー専用）。トークンの検査は登録側で掛ける。 */
export function createInternalJobsRoute(deps: InternalJobsRouteDeps) {
	return new Hono()
		.post("/claim", zValidator("json", claimInputSchema), async (c) => {
			const job = await deps.analysis.claim(c.req.valid("json").workerId);
			if (!job) return c.body(null, 204);
			return c.json({ job } satisfies z.infer<typeof claimResponseSchema>);
		})
		.post(
			"/:jobId/heartbeat",
			zValidator("json", heartbeatInputSchema),
			async (c) => {
				const { workerId, ...input } = c.req.valid("json");
				const response = await deps.analysis.heartbeat(
					c.req.param("jobId"),
					workerId,
					input,
				);
				return c.json(
					response satisfies z.infer<typeof heartbeatResponseSchema>,
				);
			},
		)
		.post(
			"/:jobId/stages/:stage/result",
			zValidator("json", stageResultInputSchema),
			async (c) => {
				const stage = stageNameSchema.safeParse(c.req.param("stage"));
				if (!stage.success) throw new HttpError(404, "Not found");
				const body = c.req.valid("json");
				const result = stageResultSchema.safeParse(body.result);
				if (!result.success || result.data.stage !== stage.data) {
					throw new HttpError(422, "invalid_result");
				}
				await deps.analysis.submitStageResult(
					c.req.param("jobId"),
					body.workerId,
					stage.data,
					result.data,
				);
				return c.body(null, 204);
			},
		)
		.post(
			"/:jobId/complete",
			zValidator("json", completeInputSchema),
			async (c) => {
				const { workerId, ...input } = c.req.valid("json");
				await deps.analysis.complete(c.req.param("jobId"), workerId, input);
				return c.body(null, 204);
			},
		);
}
