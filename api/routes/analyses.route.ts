import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { z } from "zod";
import {
	createJobInputSchema,
	type JobDetail,
	type jobDetailResponseSchema,
	type jobListResponseSchema,
	type resultsResponseSchema,
} from "../../shared/schemas/job.schema";
import { stageNameSchema } from "../../shared/schemas/stages";
import { HttpError } from "../app/http-error";
import { fileResponse } from "../lib/files";
import type { AnalysisService } from "../modules/analysis/types";
import { getAuthContextUser } from "../modules/auth/context";

type AnalysesRouteDeps = {
	analysis: AnalysisService;
	/** 状態の変化が無いときに接続確認を送る間隔（ミリ秒）。 */
	ssePingIntervalMs?: number;
};
type JobDetailResponse = z.infer<typeof jobDetailResponseSchema>;

const terminalStatuses = new Set(["succeeded", "failed", "canceled"]);

function artifactPath(requestPath: string, stage: string): string {
	const marker = `/artifacts/${stage}/`;
	const index = requestPath.indexOf(marker);
	const raw = index < 0 ? "" : requestPath.slice(index + marker.length);
	try {
		return decodeURIComponent(raw);
	} catch {
		throw new HttpError(404, "Not found");
	}
}

/** 契約 §8 の 10〜16 番。`/api` の直下に登録する。 */
export function createAnalysesRoute(deps: AnalysesRouteDeps) {
	const pingIntervalMs = deps.ssePingIntervalMs ?? 15_000;

	return new Hono()
		.get("/videos/:videoId/analyses", async (c) => {
			const user = getAuthContextUser(c);
			const jobs = await deps.analysis.listForVideo(
				user.userId,
				c.req.param("videoId"),
			);
			return c.json({ jobs } satisfies z.infer<typeof jobListResponseSchema>);
		})
		.post(
			"/videos/:videoId/analyses",
			zValidator("json", createJobInputSchema),
			async (c) => {
				const user = getAuthContextUser(c);
				const job = await deps.analysis.create(
					user.userId,
					c.req.param("videoId"),
					c.req.valid("json"),
				);
				return c.json({ job } satisfies JobDetailResponse, 201);
			},
		)
		.get("/analyses/:jobId", async (c) => {
			const user = getAuthContextUser(c);
			const job = await deps.analysis.get(user.userId, c.req.param("jobId"));
			return c.json({ job } satisfies JobDetailResponse);
		})
		.post("/analyses/:jobId/cancel", async (c) => {
			const user = getAuthContextUser(c);
			const job = await deps.analysis.cancel(user.userId, c.req.param("jobId"));
			return c.json({ job } satisfies JobDetailResponse);
		})
		.get("/analyses/:jobId/events", async (c) => {
			const user = getAuthContextUser(c);
			const queue: JobDetail[] = [];
			let wake: (() => void) | undefined;
			// 404 を返せるよう、ストリームを開く前に購読する。
			const unsubscribe = await deps.analysis.subscribe(
				user.userId,
				c.req.param("jobId"),
				(job) => {
					queue.push(job);
					wake?.();
				},
			);
			return streamSSE(c, async (stream) => {
				let aborted = false;
				stream.onAbort(() => {
					aborted = true;
					wake?.();
				});
				const waitForChange = () =>
					new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, pingIntervalMs);
						wake = () => {
							clearTimeout(timer);
							resolve();
						};
					});
				try {
					while (!aborted) {
						const job = queue.shift();
						if (!job) {
							await waitForChange();
							if (!aborted && queue.length === 0) {
								await stream.write(": ping\n\n");
							}
							continue;
						}
						await stream.writeSSE({ event: "job", data: JSON.stringify(job) });
						if (terminalStatuses.has(job.status)) break;
					}
				} finally {
					unsubscribe();
				}
			});
		})
		.get("/analyses/:jobId/results", async (c) => {
			const user = getAuthContextUser(c);
			const results = await deps.analysis.results(
				user.userId,
				c.req.param("jobId"),
			);
			return c.json({ results } satisfies z.infer<
				typeof resultsResponseSchema
			>);
		})
		.get("/analyses/:jobId/artifacts/:stage/*", async (c) => {
			const user = getAuthContextUser(c);
			const stage = stageNameSchema.safeParse(c.req.param("stage"));
			if (!stage.success) throw new HttpError(404, "Not found");
			const { slice, partial } = await deps.analysis.openArtifact(
				user.userId,
				c.req.param("jobId"),
				stage.data,
				artifactPath(c.req.path, stage.data),
				c.req.header("Range"),
			);
			return fileResponse(slice, partial);
		});
}
