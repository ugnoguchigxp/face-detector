import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaimedJob } from "../../shared/schemas/job.schema";
import { HttpError } from "../app/http-error";
import { analysisJobs } from "../db/schema";
import { requireWorkerToken } from "../middleware/worker-auth";
import {
	createHarness,
	type Harness,
	stageResult,
} from "../modules/analysis/test-kit";
import type { AnalysisService } from "../modules/analysis/types";
import { createRouteTestApp } from "../test/route-app";
import { TEST_OWNER_ID } from "../test/test-db";
import { createInternalJobsRoute } from "./internal-jobs.route";

const jobId = "22222222-2222-4222-8222-222222222222";
const claimed: ClaimedJob = {
	id: jobId,
	videoId: "11111111-1111-4111-8111-111111111111",
	videoPath: "/d/source.mp4",
	jobDir: "/d/jobs/j",
	dataDir: "/d",
	modelsDir: "/d/models",
	scopes: ["vitals"],
	stages: ["prepare", "vitals", "report"],
	subjectHint: null,
	language: "auto",
};
const result = {
	schemaVersion: 1,
	stage: "vitals",
	status: "skipped",
	reason: "low_quality",
	message: "顔が小さすぎます",
	startedAt: "2026-12-16T00:00:00.000Z",
	finishedAt: "2026-12-16T00:00:01.000Z",
	models: [],
	metrics: [],
	segments: [],
	artifacts: [],
};

function setup() {
	const analysis = {
		create: vi.fn(),
		listForVideo: vi.fn(),
		get: vi.fn(),
		cancel: vi.fn(),
		results: vi.fn(),
		openArtifact: vi.fn(),
		subscribe: vi.fn(),
		claim: vi.fn().mockResolvedValue(claimed),
		heartbeat: vi.fn().mockResolvedValue({ cancelRequested: true }),
		submitStageResult: vi.fn().mockResolvedValue(undefined),
		complete: vi.fn().mockResolvedValue(undefined),
		cancelAllForVideo: vi.fn(),
		hasRunningForVideo: vi.fn(),
	} satisfies AnalysisService;
	const app = createRouteTestApp(createInternalJobsRoute({ analysis }), {
		userId: null,
	});
	return { app, analysis };
}

const post = (app: Hono, path: string, body: unknown) =>
	app.request(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

describe("internal jobs route", () => {
	it("hands out a queued job or reports that none is waiting", async () => {
		const { app, analysis } = setup();
		const res = await post(app, "/claim", { workerId: "w1" });
		expect(await res.json()).toEqual({ job: claimed });
		expect(analysis.claim).toHaveBeenCalledWith("w1");

		analysis.claim.mockResolvedValue(null);
		expect((await post(app, "/claim", { workerId: "w1" })).status).toBe(204);
		expect((await post(app, "/claim", {})).status).toBe(400);
	});

	it("extends the lease and reports cancellation", async () => {
		const { app, analysis } = setup();
		const res = await post(app, `/${jobId}/heartbeat`, {
			workerId: "w1",
			stage: "vitals",
			progress: 0.4,
			note: "脈波を推定中",
		});
		expect(await res.json()).toEqual({ cancelRequested: true });
		expect(analysis.heartbeat).toHaveBeenCalledWith(jobId, "w1", {
			stage: "vitals",
			progress: 0.4,
			note: "脈波を推定中",
		});

		analysis.heartbeat.mockRejectedValue(new HttpError(409, "not_owner"));
		const conflict = await post(app, `/${jobId}/heartbeat`, { workerId: "w2" });
		expect(conflict.status).toBe(409);
		expect(await conflict.json()).toEqual({ message: "not_owner" });
	});

	it("accepts only results that match the contract and the stage", async () => {
		const { app, analysis } = setup();
		const path = `/${jobId}/stages/vitals/result`;
		expect((await post(app, path, { workerId: "w1", result })).status).toBe(
			204,
		);
		expect(analysis.submitStageResult).toHaveBeenCalledWith(
			jobId,
			"w1",
			"vitals",
			result,
		);

		const invalid = await post(app, path, {
			workerId: "w1",
			result: { ...result, reason: "because" },
		});
		expect(invalid.status).toBe(422);
		expect(await invalid.json()).toEqual({ message: "invalid_result" });

		const mismatch = await post(app, `/${jobId}/stages/speech/result`, {
			workerId: "w1",
			result,
		});
		expect(mismatch.status).toBe(422);

		const unknown = await post(app, `/${jobId}/stages/avatar/result`, {
			workerId: "w1",
			result,
		});
		expect(unknown.status).toBe(404);
		expect(analysis.submitStageResult).toHaveBeenCalledTimes(1);
	});

	it("completes a job", async () => {
		const { app, analysis } = setup();
		const res = await post(app, `/${jobId}/complete`, {
			workerId: "w1",
			status: "failed",
			error: "prepare failed",
		});
		expect(res.status).toBe(204);
		expect(analysis.complete).toHaveBeenCalledWith(jobId, "w1", {
			status: "failed",
			error: "prepare failed",
		});
		const invalid = await post(app, `/${jobId}/complete`, {
			workerId: "w1",
			status: "running",
		});
		expect(invalid.status).toBe(400);
	});
});

describe("worker token", () => {
	const token = "t".repeat(32);
	const app = new Hono();
	app.onError((error, c) =>
		c.json({}, error instanceof HttpError ? (error.status as 401) : 500),
	);
	app.use("*", requireWorkerToken(token));
	app.get("/", (c) => c.text("ok"));

	it("accepts only the configured bearer token", async () => {
		const get = (authorization?: string) =>
			app.request("/", {
				headers: authorization ? { Authorization: authorization } : {},
			});
		expect((await get(`Bearer ${token}`)).status).toBe(200);
		expect((await get(`Bearer ${token}x`)).status).toBe(401);
		expect((await get("Bearer ")).status).toBe(401);
		expect((await get(token)).status).toBe(401);
		expect((await get()).status).toBe(401);
	});
});

describe("internal jobs route with the real service and token", () => {
	let h: Harness;
	beforeEach(async () => {
		h = await createHarness();
	});
	afterEach(() => h.close());

	const token = "t".repeat(32);
	const build = () => {
		const route = createInternalJobsRoute({ analysis: h.service });
		const app = new Hono();
		app.onError((error, c) =>
			error instanceof HttpError
				? c.json({ message: error.message }, error.status as 401)
				: c.json({ message: "unexpected" }, 500),
		);
		app.use("/internal/*", requireWorkerToken(token));
		app.route("/internal/jobs", route);
		return app;
	};
	const call = (
		app: Hono,
		path: string,
		body: unknown,
		authorization?: string,
	) =>
		app.request(`/internal/jobs${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(authorization ? { Authorization: authorization } : {}),
			},
			body: JSON.stringify(body),
		});

	it("rejects missing and wrong tokens on every internal route", async () => {
		const app = build();
		const { jobId } = await h.startJob();
		const requests: [string, unknown][] = [
			["/claim", { workerId: "w1" }],
			[`/${jobId}/heartbeat`, { workerId: "w1" }],
			[
				`/${jobId}/stages/vitals/result`,
				{ workerId: "w1", result: stageResult("vitals") },
			],
			[`/${jobId}/complete`, { workerId: "w1", status: "failed" }],
		];
		for (const [path, body] of requests) {
			expect((await call(app, path, body)).status, `${path} no token`).toBe(
				401,
			);
			expect(
				(await call(app, path, body, "Bearer wrong")).status,
				`${path} wrong token`,
			).toBe(401);
			expect(
				(await call(app, path, body, token)).status,
				`${path} bare token`,
			).toBe(401);
		}
		expect(h.testDb.db.select().from(analysisJobs).get()?.status).toBe(
			"running",
		);
	});

	it("runs a whole job through the runner API", async () => {
		const app = build();
		const auth = `Bearer ${token}`;
		const videoId = await h.seedConsentedVideo(["vitals"]);
		const created = await h.service.create(TEST_OWNER_ID, videoId, {});

		expect((await call(app, "/claim", { workerId: "" }, auth)).status).toBe(
			400,
		);
		const claimRes = await call(app, "/claim", { workerId: "w1" }, auth);
		expect(claimRes.status).toBe(200);
		const { job } = (await claimRes.json()) as { job: ClaimedJob };
		expect(job).toMatchObject({
			id: created.id,
			stages: ["prepare", "vitals", "report"],
		});
		expect((await call(app, "/claim", { workerId: "w2" }, auth)).status).toBe(
			204,
		);

		const beat = await call(
			app,
			`/${job.id}/heartbeat`,
			{ workerId: "w1", stage: "prepare", progress: 0.3 },
			auth,
		);
		expect(await beat.json()).toEqual({ cancelRequested: false });
		const stranger = await call(
			app,
			`/${job.id}/heartbeat`,
			{ workerId: "w2" },
			auth,
		);
		expect([stranger.status, await stranger.json()]).toEqual([
			409,
			{ message: "not_owner" },
		]);
		expect(
			(
				await call(
					app,
					"/00000000-0000-4000-8000-000000000000/heartbeat",
					{ workerId: "w1" },
					auth,
				)
			).status,
		).toBe(404);

		await h.service.cancel(TEST_OWNER_ID, job.id);
		const afterCancel = await call(
			app,
			`/${job.id}/heartbeat`,
			{ workerId: "w1" },
			auth,
		);
		expect(await afterCancel.json()).toEqual({ cancelRequested: true });

		await h.writeStageFile(job.videoId, job.id, "prepare", "quality.json");
		const prepare = stageResult("prepare", {
			artifacts: [
				{
					kind: "json",
					name: "prepare.quality",
					path: "quality.json",
					mediaType: "application/json",
					description: "品質",
				},
			],
		});
		const submit = (stage: string, result: unknown) =>
			call(
				app,
				`/${job.id}/stages/${stage}/result`,
				{ workerId: "w1", result },
				auth,
			);
		expect((await submit("prepare", prepare)).status).toBe(204);
		const missing = await submit(
			"vitals",
			stageResult("vitals", {
				artifacts: [
					{
						kind: "timeseries",
						name: "vitals.pulse_wave",
						path: "nope.json",
						mediaType: "application/json",
						description: "x",
					},
				],
			}),
		);
		expect(missing.status).toBe(422);
		const notOwner = await call(
			app,
			`/${job.id}/stages/prepare/result`,
			{ workerId: "w2", result: prepare },
			auth,
		);
		expect(notOwner.status).toBe(409);

		expect(
			(
				await call(
					app,
					`/${job.id}/complete`,
					{ workerId: "w1", status: "canceled" },
					auth,
				)
			).status,
		).toBe(204);
		const detail = await h.service.get(TEST_OWNER_ID, job.id);
		expect(detail.status).toBe("canceled");
		expect(detail.stages.map((s) => s.status)).toEqual([
			"ok",
			"skipped",
			"skipped",
		]);
		const repeat = await call(
			app,
			`/${job.id}/complete`,
			{ workerId: "w1", status: "canceled" },
			auth,
		);
		expect(repeat.status).toBe(409);
	});
});
