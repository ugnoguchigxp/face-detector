import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobDetail } from "../../shared/schemas/job.schema";
import { HttpError } from "../app/http-error";
import { analysisJobs } from "../db/schema";
import {
	createHarness,
	type Harness,
	stageResult,
} from "../modules/analysis/test-kit";
import type { AnalysisService } from "../modules/analysis/types";
import { createRouteTestApp } from "../test/route-app";
import { OTHER_OWNER_ID, TEST_OWNER_ID } from "../test/test-db";
import { createAnalysesRoute } from "./analyses.route";

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";

function job(status: JobDetail["status"]): JobDetail {
	return {
		id: jobId,
		videoId,
		scopes: ["vitals"],
		language: "auto",
		status,
		error: null,
		cancelRequested: false,
		createdAt: "2026-12-16T00:00:00.000Z",
		startedAt: null,
		finishedAt: null,
		stages: [],
	};
}

function setup(ssePingIntervalMs?: number) {
	const analysis = {
		create: vi.fn().mockResolvedValue(job("queued")),
		listForVideo: vi.fn().mockResolvedValue([job("queued")]),
		get: vi.fn().mockResolvedValue(job("running")),
		cancel: vi.fn().mockResolvedValue(job("canceled")),
		results: vi.fn().mockResolvedValue([]),
		openArtifact: vi.fn(),
		subscribe: vi.fn(),
		claim: vi.fn(),
		heartbeat: vi.fn(),
		submitStageResult: vi.fn(),
		complete: vi.fn(),
		cancelAllForVideo: vi.fn(),
		hasRunningForVideo: vi.fn(),
	} satisfies AnalysisService;
	const app = createRouteTestApp(
		createAnalysesRoute({ analysis, ssePingIntervalMs }),
	);
	return { app, analysis };
}

const json = (body: unknown) => ({
	method: "POST",
	headers: { "Content-Type": "application/json" },
	body: JSON.stringify(body),
});

describe("analyses route", () => {
	it("lists and creates jobs for a video", async () => {
		const { app, analysis } = setup();
		const list = await app.request(`/videos/${videoId}/analyses`);
		expect(await list.json()).toEqual({ jobs: [job("queued")] });
		expect(analysis.listForVideo).toHaveBeenCalledWith(TEST_OWNER_ID, videoId);

		const created = await app.request(
			`/videos/${videoId}/analyses`,
			json({ scopes: ["vitals"], language: "ja" }),
		);
		expect(created.status).toBe(201);
		expect(await created.json()).toEqual({ job: job("queued") });
		expect(analysis.create).toHaveBeenCalledWith(TEST_OWNER_ID, videoId, {
			scopes: ["vitals"],
			language: "ja",
		});

		const invalid = await app.request(
			`/videos/${videoId}/analyses`,
			json({ scopes: ["blood_type"] }),
		);
		expect(invalid.status).toBe(400);
	});

	it("gets, cancels, and reads results", async () => {
		const { app, analysis } = setup();
		expect(await (await app.request(`/analyses/${jobId}`)).json()).toEqual({
			job: job("running"),
		});
		const canceled = await app.request(`/analyses/${jobId}/cancel`, {
			method: "POST",
		});
		expect(await canceled.json()).toEqual({ job: job("canceled") });
		expect(analysis.cancel).toHaveBeenCalledWith(TEST_OWNER_ID, jobId);
		const results = await app.request(`/analyses/${jobId}/results`);
		expect(await results.json()).toEqual({ results: [] });
	});

	it("streams job states until a terminal state", async () => {
		const { app, analysis } = setup();
		const unsubscribe = vi.fn();
		analysis.subscribe.mockImplementation(async (_owner, _job, listener) => {
			listener(job("running"));
			setTimeout(() => listener(job("succeeded")), 5);
			return unsubscribe;
		});
		const res = await app.request(`/analyses/${jobId}/events`);
		expect(res.headers.get("Content-Type")).toContain("text/event-stream");
		const text = await res.text();
		const events = text
			.split("\n\n")
			.filter((block) => block.startsWith("event: job"))
			.map((block) => JSON.parse(block.split("data: ")[1]).status);
		expect(events).toEqual(["running", "succeeded"]);
		expect(unsubscribe).toHaveBeenCalledTimes(1);
		expect(analysis.subscribe).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			jobId,
			expect.any(Function),
		);
	});

	it("sends pings while nothing changes", async () => {
		const { app, analysis } = setup(5);
		analysis.subscribe.mockImplementation(async (_owner, _job, listener) => {
			setTimeout(() => listener(job("failed")), 30);
			return () => undefined;
		});
		const text = await (await app.request(`/analyses/${jobId}/events`)).text();
		expect(text).toContain(": ping");
		expect(text).toContain('"status":"failed"');
	});

	it("unsubscribes when the client disconnects", async () => {
		const { app, analysis } = setup();
		const unsubscribe = vi.fn();
		analysis.subscribe.mockImplementation(async (_owner, _job, listener) => {
			listener(job("running"));
			return unsubscribe;
		});
		const res = await app.request(`/analyses/${jobId}/events`);
		const reader = res.body?.getReader();
		await reader?.read();
		await reader?.cancel();
		await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));
	});

	it("returns 404 before opening the stream for unknown jobs", async () => {
		const { app, analysis } = setup();
		analysis.subscribe.mockRejectedValue(new HttpError(404, "Not found"));
		const res = await app.request(`/analyses/${jobId}/events`);
		expect(res.status).toBe(404);
	});

	it("serves registered artifacts", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-route-"));
		const filePath = path.join(dir, "roi overlay.jpg");
		await fs.writeFile(filePath, "jpeg");
		const { app, analysis } = setup();
		analysis.openArtifact.mockResolvedValue({
			slice: {
				path: filePath,
				start: 0,
				end: 3,
				size: 4,
				mediaType: "image/jpeg",
			},
			partial: false,
		});
		const res = await app.request(
			`/analyses/${jobId}/artifacts/vitals/debug/roi%20overlay.jpg`,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("image/jpeg");
		expect(await res.text()).toBe("jpeg");
		expect(analysis.openArtifact).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			jobId,
			"vitals",
			"debug/roi overlay.jpg",
			undefined,
		);
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("returns 404 for unknown stages and malformed paths", async () => {
		const { app, analysis } = setup();
		const unknown = await app.request(
			`/analyses/${jobId}/artifacts/avatar/x.json`,
		);
		expect(unknown.status).toBe(404);
		const malformed = await app.request(
			`/analyses/${jobId}/artifacts/vitals/%E0%A4%A`,
		);
		expect(malformed.status).toBe(404);
		expect(analysis.openArtifact).not.toHaveBeenCalled();
	});
});

describe("analyses route with the real service", () => {
	let h: Harness;
	beforeEach(async () => {
		h = await createHarness();
	});
	afterEach(() => h.close());

	const realApp = (userId?: string | null, ssePingIntervalMs?: number) =>
		createRouteTestApp(
			createAnalysesRoute({ analysis: h.service, ssePingIntervalMs }),
			{ userId },
		);

	it("answers 401-equivalent for every public route when nobody is logged in", async () => {
		const app = realApp(null);
		const videoId = await h.seedConsentedVideo();
		const requests: [string, string][] = [
			["GET", `/videos/${videoId}/analyses`],
			["POST", `/videos/${videoId}/analyses`],
			["GET", `/analyses/${jobId}`],
			["POST", `/analyses/${jobId}/cancel`],
			["GET", `/analyses/${jobId}/events`],
			["GET", `/analyses/${jobId}/results`],
			["GET", `/analyses/${jobId}/artifacts/vitals/pulse.json`],
		];
		for (const [method, path] of requests) {
			const res = await app.request(path, {
				method,
				headers: { "Content-Type": "application/json" },
				body: method === "POST" ? "{}" : undefined,
			});
			expect(res.status, `${method} ${path}`).toBe(401);
		}
		expect(h.testDb.db.select().from(analysisJobs).all()).toEqual([]);
	});

	it("creates, lists, gets and cancels a job end to end", async () => {
		const app = realApp();
		const videoId = await h.seedConsentedVideo(["vitals"]);
		const created = await app.request(`/videos/${videoId}/analyses`, json({}));
		expect(created.status).toBe(201);
		const { job: createdJob } = (await created.json()) as { job: JobDetail };
		expect(createdJob.stages.map((s) => s.stage)).toEqual([
			"prepare",
			"vitals",
			"report",
		]);

		const duplicate = await app.request(
			`/videos/${videoId}/analyses`,
			json({}),
		);
		expect(duplicate.status).toBe(409);
		expect(await duplicate.json()).toEqual({ message: "job_active" });

		const list = await app.request(`/videos/${videoId}/analyses`);
		expect(
			((await list.json()) as { jobs: { id: string }[] }).jobs.map((j) => j.id),
		).toEqual([createdJob.id]);
		expect((await app.request(`/analyses/${createdJob.id}`)).status).toBe(200);
		expect(
			await (await app.request(`/analyses/${createdJob.id}/results`)).json(),
		).toEqual({ results: [] });

		const canceled = await app.request(`/analyses/${createdJob.id}/cancel`, {
			method: "POST",
		});
		expect(((await canceled.json()) as { job: JobDetail }).job.status).toBe(
			"canceled",
		);
		const again = await app.request(`/analyses/${createdJob.id}/cancel`, {
			method: "POST",
		});
		expect(again.status).toBe(409);
		expect(await again.json()).toEqual({ message: "already_finished" });
	});

	it("maps consent failures to the contract's status codes", async () => {
		const app = realApp();
		const noConsent = await h.seedVideo();
		const res = await app.request(`/videos/${noConsent}/analyses`, json({}));
		expect([res.status, await res.json()]).toEqual([
			409,
			{ message: "no_consent" },
		]);

		const videoId = await h.seedConsentedVideo(["vitals"]);
		const outOfScope = await app.request(
			`/videos/${videoId}/analyses`,
			json({ scopes: ["speech"] }),
		);
		expect([outOfScope.status, await outOfScope.json()]).toEqual([
			422,
			{ message: "scope_not_consented" },
		]);
		expect(
			(await app.request(`/videos/${videoId}/analyses`, json({ scopes: [] })))
				.status,
		).toBe(400);
	});

	it("returns 404 for other people's jobs on every route", async () => {
		const { jobId: ownJob, videoId } = await h.startJob();
		const stranger = realApp(OTHER_OWNER_ID);
		for (const [method, path] of [
			["GET", `/videos/${videoId}/analyses`],
			["GET", `/analyses/${ownJob}`],
			["POST", `/analyses/${ownJob}/cancel`],
			["GET", `/analyses/${ownJob}/events`],
			["GET", `/analyses/${ownJob}/results`],
			["GET", `/analyses/${ownJob}/artifacts/vitals/pulse.json`],
		]) {
			const res = await stranger.request(path, { method });
			expect(res.status, `${method} ${path}`).toBe(404);
		}
	});

	it("streams the current state first and closes after the final state", async () => {
		const { jobId, workerId } = await h.startJob();
		const app = realApp();
		const res = await app.request(`/analyses/${jobId}/events`);
		expect(res.headers.get("Content-Type")).toContain("text/event-stream");
		setTimeout(() => {
			void h.service
				.heartbeat(jobId, workerId, { stage: "prepare", progress: 0.5 })
				.then(() => h.service.complete(jobId, workerId, { status: "failed" }));
		}, 10);
		const text = await res.text();
		const events = text
			.split("\n\n")
			.filter((block) => block.startsWith("event: job"))
			.map((block) => JSON.parse(block.split("data: ")[1]) as JobDetail);
		expect(events[0]).toMatchObject({ id: jobId, status: "running" });
		expect(events.at(-1)?.status).toBe("failed");
		expect(events.length).toBeGreaterThanOrEqual(2);
	});

	it("serves registered artifacts with Range, and 404 for the rest", async () => {
		const { jobId, videoId, workerId } = await h.startJob();
		await h.writeStageFile(
			videoId,
			jobId,
			"vitals",
			"debug/roi overlay.jpg",
			"0123456789",
		);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"vitals",
			stageResult("vitals", {
				artifacts: [
					{
						kind: "image",
						name: "vitals.roi_overlay",
						path: "debug/roi overlay.jpg",
						mediaType: "image/jpeg",
						description: "領域",
					},
				],
			}),
		);
		const app = realApp();
		const url = `/analyses/${jobId}/artifacts/vitals/debug/roi%20overlay.jpg`;
		const full = await app.request(url);
		expect(full.status).toBe(200);
		expect(full.headers.get("Content-Type")).toBe("image/jpeg");
		expect(await full.text()).toBe("0123456789");

		const part = await app.request(url, { headers: { Range: "bytes=1-3" } });
		expect(part.status).toBe(206);
		expect(part.headers.get("Content-Range")).toBe("bytes 1-3/10");
		expect(await part.text()).toBe("123");

		for (const other of [
			`/analyses/${jobId}/artifacts/vitals/debug/other.jpg`,
			`/analyses/${jobId}/artifacts/vitals/%2e%2e/prepare/quality.json`,
			`/analyses/${jobId}/artifacts/prepare/debug/roi%20overlay.jpg`,
		]) {
			expect((await app.request(other)).status, other).toBe(404);
		}
	});
});
