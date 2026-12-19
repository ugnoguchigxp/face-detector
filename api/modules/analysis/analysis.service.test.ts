import fs from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobDetail } from "../../../shared/schemas/job.schema";
import {
	type StageResult,
	stageResultSchema,
} from "../../../shared/schemas/stage-result.schema";
import { planStages } from "../../../shared/schemas/stages";
import { HttpError } from "../../app/http-error";
import { analysisJobs, artifacts, consents, jobStages } from "../../db/schema";
import { OTHER_OWNER_ID, TEST_OWNER_ID } from "../../test/test-db";
import { createAnalysisService, LEASE_MS } from "./index";
import {
	createHarness,
	type Harness,
	pulseArtifact,
	stageResult,
} from "./test-kit";

let h: Harness;
beforeEach(async () => {
	h = await createHarness();
});
afterEach(() => h.close());

async function expectHttp(
	promise: Promise<unknown>,
	status: number,
	message?: string,
) {
	const error = await promise.then(
		() => null,
		(caught: unknown) => caught,
	);
	expect(error).toBeInstanceOf(HttpError);
	expect((error as HttpError).status).toBe(status);
	if (message) expect((error as HttpError).message).toBe(message);
}

const jobRow = (id: string) =>
	h.testDb.db.select().from(analysisJobs).where(eq(analysisJobs.id, id)).get();
const stageRow = (jobId: string, stage: string) =>
	h.testDb.db
		.select()
		.from(jobStages)
		.where(and(eq(jobStages.jobId, jobId), eq(jobStages.stage, stage)))
		.get();
const artifactRows = (jobId: string) =>
	h.testDb.db.select().from(artifacts).where(eq(artifacts.jobId, jobId)).all();

describe("create", () => {
	it("returns 404 for a video that is not the caller's", async () => {
		const videoId = await h.seedVideo(OTHER_OWNER_ID);
		await h.seedConsent(videoId, { ownerId: OTHER_OWNER_ID });
		await expectHttp(h.service.create(TEST_OWNER_ID, videoId, {}), 404);
		await expectHttp(
			h.service.create(
				TEST_OWNER_ID,
				"00000000-0000-4000-8000-000000000000",
				{},
			),
			404,
		);
	});

	it("refuses to start without consent", async () => {
		const videoId = await h.seedVideo();
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {}),
			409,
			"no_consent",
		);
		expect(h.testDb.db.select().from(analysisJobs).all()).toEqual([]);
	});

	it("requires evidence for written consent", async () => {
		const noEvidence = await h.seedVideo();
		await h.seedConsent(noEvidence, { method: "written", evidence: false });
		await expectHttp(
			h.service.create(TEST_OWNER_ID, noEvidence, {}),
			409,
			"evidence_required",
		);

		const withEvidence = await h.seedVideo();
		await h.seedConsent(withEvidence, { method: "written", evidence: true });
		const job = await h.service.create(TEST_OWNER_ID, withEvidence, {});
		expect(job.status).toBe("queued");
	});

	it("rejects scopes that were not consented or are empty", async () => {
		const videoId = await h.seedConsentedVideo(["vitals"]);
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {
				scopes: ["vitals", "speech"],
			}),
			422,
			"scope_not_consented",
		);
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, { scopes: [] }),
			422,
		);
		expect(h.testDb.db.select().from(analysisJobs).all()).toEqual([]);
	});

	it("does not create a job when only non-analysis scopes are consented", async () => {
		const videoId = await h.seedConsentedVideo(["external_api"]);
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {}),
			422,
			"no_analysis_scope",
		);
	});

	it("plans exactly the stages of planStages for vitals", async () => {
		const videoId = await h.seedConsentedVideo(["vitals"]);
		const job = await h.service.create(TEST_OWNER_ID, videoId, {});
		expect(planStages(["vitals"])).toEqual(["prepare", "vitals", "report"]);
		expect(job.stages.map((stage) => stage.stage)).toEqual(
			planStages(["vitals"]),
		);
		expect(job).toMatchObject({
			videoId,
			scopes: ["vitals"],
			language: "auto",
			status: "queued",
			error: null,
			cancelRequested: false,
			startedAt: null,
			finishedAt: null,
		});
		for (const stage of job.stages) {
			expect(stage).toMatchObject({
				status: "pending",
				progress: 0,
				note: null,
				reason: null,
				message: null,
			});
		}
		const positions = h.testDb.db
			.select()
			.from(jobStages)
			.where(eq(jobStages.jobId, job.id))
			.all()
			.sort((a, b) => a.position - b.position)
			.map((row) => row.stage);
		expect(positions).toEqual(["prepare", "vitals", "report"]);
	});

	it("uses every consented scope by default and keeps a requested subset", async () => {
		const videoId = await h.seedConsentedVideo([
			"speech",
			"vitals",
			"expression",
		]);
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {}),
			422,
			"single_speaker_confirmation_required",
		);
		const all = await h.service.create(TEST_OWNER_ID, videoId, {
			singleSpeakerConfirmed: true,
			language: "ja",
		});
		expect(all.scopes).toEqual(["vitals", "expression", "speech"]);
		expect(all.language).toBe("ja");
		expect(jobRow(all.id)?.singleSpeakerConfirmedAt).toEqual(h.clock.now());
		expect(all.stages.map((stage) => stage.stage)).toEqual(
			planStages(["vitals", "expression", "speech"]),
		);
		await h.service.cancel(TEST_OWNER_ID, all.id);

		const subset = await h.service.create(TEST_OWNER_ID, videoId, {
			scopes: ["speech", "speech"],
			singleSpeakerConfirmed: true,
		});
		expect(subset.scopes).toEqual(["speech"]);
		expect(subset.stages.map((stage) => stage.stage)).toEqual(
			planStages(["speech"]),
		);
	});

	it("allows only one active job per video", async () => {
		const videoId = await h.seedConsentedVideo();
		const first = await h.service.create(TEST_OWNER_ID, videoId, {});
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {}),
			409,
			"job_active",
		);

		await h.service.claim("w1");
		await expectHttp(
			h.service.create(TEST_OWNER_ID, videoId, {}),
			409,
			"job_active",
		);
		expect(h.testDb.db.select().from(analysisJobs).all()).toHaveLength(1);

		await h.service.complete(first.id, "w1", { status: "failed" });
		const second = await h.service.create(TEST_OWNER_ID, videoId, {});
		expect(second.id).not.toBe(first.id);
	});

	it("takes a job whose runner disappeared out of the way", async () => {
		const { videoId } = await h.startJob();
		h.clock.advance(LEASE_MS + 1000);
		const next = await h.service.create(TEST_OWNER_ID, videoId, {});
		expect(next.status).toBe("queued");
	});

	it("rolls back both tables when the insert fails", async () => {
		const videoId = await h.seedConsentedVideo();
		const service = createAnalysisService(
			{
				db: h.testDb.client,
				env: h.env,
				consent: {
					get: async () => ({
						id: "c",
						videoId,
						policyVersion: "t",
						scopes: ["vitals"],
						method: "self",
						subjectName: null,
						subjectHint: null,
						hasEvidence: false,
						grantedAt: "2026-12-16T00:00:00.000Z",
					}),
				} as never,
			},
			{ now: h.clock.now, newId: () => "same" },
		);
		await service.create(TEST_OWNER_ID, videoId, {});
		await h.service.cancel(TEST_OWNER_ID, "same");
		// 同じ ID の2回目は主キー違反。ジョブも段階も増えない。
		await expect(service.create(TEST_OWNER_ID, videoId, {})).rejects.toThrow();
		expect(h.testDb.db.select().from(analysisJobs).all()).toHaveLength(1);
		expect(h.testDb.db.select().from(jobStages).all()).toHaveLength(3);
	});
});

describe("listForVideo / get / results", () => {
	it("lists newest first and breaks ties by id", async () => {
		const videoId = await h.seedConsentedVideo();
		const ids = ["a-1", "a-3", "a-2"];
		const service = createAnalysisService(
			{
				db: h.testDb.client,
				env: h.env,
				consent: {
					get: async () => ({
						id: "c",
						videoId,
						scopes: ["vitals"],
						method: "self",
						hasEvidence: false,
					}),
				} as never,
			},
			{ now: h.clock.now, newId: () => ids.shift() as string },
		);
		await service.create(TEST_OWNER_ID, videoId, {});
		await service.cancel(TEST_OWNER_ID, "a-1");
		await service.create(TEST_OWNER_ID, videoId, {});
		await service.cancel(TEST_OWNER_ID, "a-3");
		await service.create(TEST_OWNER_ID, videoId, {});
		const jobs = await service.listForVideo(TEST_OWNER_ID, videoId);
		expect(jobs.map((job) => job.id)).toEqual(["a-3", "a-2", "a-1"]);
		await expectHttp(service.listForVideo(OTHER_OWNER_ID, videoId), 404);
	});

	it("hides other people's jobs", async () => {
		const { jobId } = await h.startJob();
		await expectHttp(h.service.get(OTHER_OWNER_ID, jobId), 404);
		await expectHttp(h.service.results(OTHER_OWNER_ID, jobId), 404);
		await expectHttp(h.service.cancel(OTHER_OWNER_ID, jobId), 404);
		await expectHttp(
			h.service.openArtifact(OTHER_OWNER_ID, jobId, "vitals", "pulse.json"),
			404,
		);
		await expectHttp(
			h.service.subscribe(OTHER_OWNER_ID, jobId, () => undefined),
			404,
		);
		await expectHttp(h.service.get(TEST_OWNER_ID, "missing"), 404);
	});

	it("returns only stages that have a result, in plan order", async () => {
		const { jobId, workerId } = await h.startJob();
		expect(await h.service.results(TEST_OWNER_ID, jobId)).toEqual([]);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"vitals",
			stageResult("vitals"),
		);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"prepare",
			stageResult("prepare"),
		);
		const results = await h.service.results(TEST_OWNER_ID, jobId);
		expect(results.map((result) => result.stage)).toEqual([
			"prepare",
			"vitals",
		]);
	});
});

describe("claim", () => {
	it("hands out the oldest queued job with absolute paths and the subject hint", async () => {
		const hint = { t: 1.5, x: 0.4, y: 0.5 };
		const olderVideo = await h.seedConsentedVideo(["vitals"], {
			subjectHint: hint,
		});
		const older = await h.service.create(TEST_OWNER_ID, olderVideo, {
			language: "en",
		});
		h.clock.advance(1000);
		const newerVideo = await h.seedConsentedVideo(["speech"]);
		const newer = await h.service.create(TEST_OWNER_ID, newerVideo, {
			singleSpeakerConfirmed: true,
		});

		const claimed = await h.service.claim("w1");
		expect(claimed).toEqual({
			id: older.id,
			videoId: olderVideo,
			videoPath: h.storage.sourcePath(olderVideo, "mp4"),
			jobDir: h.storage.jobDir(olderVideo, older.id),
			dataDir: h.storage.dataDir,
			modelsDir: h.storage.modelsDir,
			scopes: ["vitals"],
			stages: ["prepare", "vitals", "report"],
			subjectHint: hint,
			language: "en",
		});
		expect(path.isAbsolute(claimed?.videoPath ?? "")).toBe(true);
		const row = jobRow(older.id);
		expect(row).toMatchObject({ status: "running", workerId: "w1" });
		expect(row?.startedAt).toEqual(h.clock.now());
		expect(row?.leaseExpiresAt).toEqual(
			new Date(h.clock.now().getTime() + LEASE_MS),
		);

		expect((await h.service.claim("w2"))?.id).toBe(newer.id);
		expect(await h.service.claim("w3")).toBeNull();
	});

	it("gives a single job to only one of two simultaneous runners", async () => {
		const videoId = await h.seedConsentedVideo();
		await h.service.create(TEST_OWNER_ID, videoId, {});
		const [a, b] = await Promise.all([
			h.service.claim("w1"),
			h.service.claim("w2"),
		]);
		expect([a, b].filter((job) => job !== null)).toHaveLength(1);
	});

	it("gives two jobs to two simultaneous runners without overlap", async () => {
		const first = await h.seedConsentedVideo();
		const second = await h.seedConsentedVideo();
		await h.service.create(TEST_OWNER_ID, first, {});
		await h.service.create(TEST_OWNER_ID, second, {});
		const [a, b] = await Promise.all([
			h.service.claim("w1"),
			h.service.claim("w2"),
		]);
		expect(a?.id).toBeDefined();
		expect(b?.id).toBeDefined();
		expect(a?.id).not.toBe(b?.id);
	});

	it("fails a running job after the lease expires, on the next claim", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.heartbeat(jobId, workerId, {
			stage: "prepare",
			progress: 0.5,
		});

		h.clock.advance(LEASE_MS - 1000);
		await h.service.claim("w2");
		expect(jobRow(jobId)?.status).toBe("running");

		h.clock.advance(61_000);
		expect(await h.service.claim("w2")).toBeNull();
		const row = jobRow(jobId);
		expect(row).toMatchObject({
			status: "failed",
			error: "worker_lost",
			leaseExpiresAt: null,
		});
		expect(row?.finishedAt).toEqual(h.clock.now());

		// 動いていた段階は crashed、残りは実行されなかった。
		const detail = await h.service.get(TEST_OWNER_ID, jobId);
		expect(detail.stages.map((s) => [s.stage, s.status, s.reason])).toEqual([
			["prepare", "failed", "crashed"],
			["vitals", "skipped", "dependency_failed"],
			["report", "skipped", "dependency_failed"],
		]);
		for (const result of await h.service.results(TEST_OWNER_ID, jobId)) {
			expect(stageResultSchema.safeParse(result).success).toBe(true);
		}
		// 期限切れのジョブへの生存通知は拒否される。
		await expectHttp(
			h.service.heartbeat(jobId, workerId, {}),
			409,
			"not_owner",
		);
	});

	it("fails an expired job on get, and reports it to subscribers", async () => {
		const { jobId } = await h.startJob();
		const seen: JobDetail[] = [];
		await h.service.subscribe(TEST_OWNER_ID, jobId, (job) => seen.push(job));
		h.clock.advance(LEASE_MS + 1);
		const detail = await h.service.get(TEST_OWNER_ID, jobId);
		expect(detail).toMatchObject({ status: "failed", error: "worker_lost" });
		expect(seen.map((job) => job.status)).toEqual(["running", "failed"]);
	});

	it("does not start a job whose consent record is gone", async () => {
		const videoId = await h.seedConsentedVideo();
		const job = await h.service.create(TEST_OWNER_ID, videoId, {});
		h.testDb.db.delete(consents).where(eq(consents.videoId, videoId)).run();
		expect(await h.service.claim("w1")).toBeNull();
		expect(jobRow(job.id)).toMatchObject({
			status: "failed",
			error: "consent_missing",
		});
		expect(
			(await h.service.get(TEST_OWNER_ID, job.id)).stages.every(
				(s) => s.status === "skipped",
			),
		).toBe(true);
	});

	it.each(["2026-12-v1", "2026-12-v2"])(
		"rejects unconfirmed queued speech with consent %s and claims the next job",
		async (policyVersion) => {
			const videoId = await h.seedConsentedVideo(["speech", "vitals"]);
			const legacy = await h.service.create(TEST_OWNER_ID, videoId, {
				singleSpeakerConfirmed: true,
			});
			h.testDb.db
				.update(consents)
				.set({ policyVersion })
				.where(eq(consents.videoId, videoId))
				.run();
			h.testDb.db
				.update(analysisJobs)
				.set({ singleSpeakerConfirmedAt: null })
				.where(eq(analysisJobs.id, legacy.id))
				.run();
			const seen: JobDetail[] = [];
			await h.service.subscribe(TEST_OWNER_ID, legacy.id, (job) =>
				seen.push(job),
			);
			h.clock.advance(1);
			const other = await h.service.create(
				TEST_OWNER_ID,
				await h.seedConsentedVideo(),
				{
					singleSpeakerConfirmed: true,
				},
			);
			expect(jobRow(other.id)?.singleSpeakerConfirmedAt).toBeNull();
			expect((await h.service.claim("w1"))?.id).toBe(other.id);
			const rejected = await h.service.get(TEST_OWNER_ID, legacy.id);
			expect(rejected).toMatchObject({
				status: "failed",
				error: "single_speaker_confirmation_required",
				startedAt: null,
			});
			expect(rejected.stages.map((s) => [s.status, s.reason])).toEqual(
				legacy.stages.map(() => ["skipped", "dependency_failed"]),
			);
			expect(seen.map((job) => job.status)).toEqual(["queued", "failed"]);
			const retried = await h.service.create(TEST_OWNER_ID, videoId, {
				singleSpeakerConfirmed: true,
			});
			const claims = await Promise.all([
				h.service.claim("w2"),
				h.service.claim("w3"),
			]);
			expect(claims.flatMap((claim) => (claim ? [claim.id] : []))).toEqual([
				retried.id,
			]);
		},
	);
});

describe("heartbeat", () => {
	it("extends the lease and tracks stage progress", async () => {
		const { jobId, workerId } = await h.startJob();
		h.clock.advance(30_000);
		const first = await h.service.heartbeat(jobId, workerId, {
			stage: "prepare",
			progress: 0.25,
			note: "顔を追跡中",
		});
		expect(first).toEqual({ cancelRequested: false });
		expect(jobRow(jobId)?.leaseExpiresAt).toEqual(
			new Date(h.clock.now().getTime() + LEASE_MS),
		);
		const started = stageRow(jobId, "prepare");
		expect(started).toMatchObject({
			status: "running",
			progress: 0.25,
			note: "顔を追跡中",
		});
		expect(started?.startedAt).toEqual(h.clock.now());

		h.clock.advance(5000);
		await h.service.heartbeat(jobId, workerId, {
			stage: "prepare",
			progress: 0.5,
		});
		const later = stageRow(jobId, "prepare");
		expect(later).toMatchObject({ progress: 0.5, note: "顔を追跡中" });
		expect(later?.startedAt).toEqual(started?.startedAt);

		// 段階を指定しない生存通知は、期限だけ延ばす。
		await h.service.heartbeat(jobId, workerId, {});
		expect(stageRow(jobId, "prepare")?.progress).toBe(0.5);

		// 次の段階に入ると、前の注記は引き継がない。
		await h.service.heartbeat(jobId, workerId, { stage: "vitals" });
		expect(stageRow(jobId, "vitals")).toMatchObject({
			status: "running",
			progress: 0,
			note: null,
		});
	});

	it("does not reopen a stage that already has a result", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.submitStageResult(
			jobId,
			workerId,
			"prepare",
			stageResult("prepare"),
		);
		await h.service.heartbeat(jobId, workerId, {
			stage: "prepare",
			progress: 0.1,
		});
		expect(stageRow(jobId, "prepare")).toMatchObject({
			status: "ok",
			progress: 1,
		});
	});

	it("rejects other workers, finished jobs, unknown jobs and unplanned stages", async () => {
		const { jobId, workerId } = await h.startJob();
		await expectHttp(
			h.service.heartbeat(jobId, "intruder", {}),
			409,
			"not_owner",
		);
		await expectHttp(h.service.heartbeat("missing", workerId, {}), 404);
		await expectHttp(
			h.service.heartbeat(jobId, workerId, { stage: "speech" }),
			422,
			"stage_not_planned",
		);
		await h.service.complete(jobId, workerId, { status: "failed" });
		await expectHttp(
			h.service.heartbeat(jobId, workerId, {}),
			409,
			"not_owner",
		);
	});
});

describe("submitStageResult", () => {
	it("registers artifacts that exist, with their sizes", async () => {
		const { jobId, videoId, workerId } = await h.startJob();
		await h.writeStageFile(videoId, jobId, "vitals", "pulse.json", '{"a":1}');
		const result = stageResult("vitals", { artifacts: [pulseArtifact] });
		await h.service.submitStageResult(jobId, workerId, "vitals", result);

		expect(artifactRows(jobId)).toEqual([
			expect.objectContaining({
				jobId,
				stage: "vitals",
				kind: "timeseries",
				name: "vitals.pulse_wave",
				path: "pulse.json",
				mediaType: "application/json",
				sizeBytes: 7,
				description: "脈波",
			}),
		]);
		expect(stageRow(jobId, "vitals")).toMatchObject({
			status: "ok",
			progress: 1,
		});
		expect(stageRow(jobId, "vitals")?.finishedAt).toEqual(h.clock.now());
		expect(await h.service.results(TEST_OWNER_ID, jobId)).toEqual([result]);
	});

	it("overwrites on resend without duplicating artifacts", async () => {
		const { jobId, videoId, workerId } = await h.startJob();
		await h.writeStageFile(videoId, jobId, "vitals", "pulse.json");
		await h.writeStageFile(videoId, jobId, "vitals", "debug/roi.jpg", "jpeg");
		const first = stageResult("vitals", { artifacts: [pulseArtifact] });
		await h.service.submitStageResult(jobId, workerId, "vitals", first);
		await h.service.submitStageResult(jobId, workerId, "vitals", first);
		expect(artifactRows(jobId)).toHaveLength(1);

		const second = stageResult("vitals", {
			status: "failed",
			reason: "crashed",
			message: "再実行",
			artifacts: [
				{
					kind: "image",
					name: "vitals.roi_overlay",
					path: "debug/roi.jpg",
					mediaType: "image/jpeg",
					description: "領域",
				},
			],
		});
		await h.service.submitStageResult(jobId, workerId, "vitals", second);
		expect(artifactRows(jobId).map((row) => row.path)).toEqual([
			"debug/roi.jpg",
		]);
		expect(stageRow(jobId, "vitals")?.status).toBe("failed");
		expect(await h.service.results(TEST_OWNER_ID, jobId)).toEqual([second]);
		// 結果を持たない成果物の無い再送でも消える。
		await h.service.submitStageResult(
			jobId,
			workerId,
			"vitals",
			stageResult("vitals"),
		);
		expect(artifactRows(jobId)).toEqual([]);
	});

	it("rejects malformed results, mismatched stages and unplanned stages with 422", async () => {
		const { jobId, workerId } = await h.startJob();
		const broken = {
			...stageResult("vitals"),
			reason: "because",
		} as unknown as StageResult;
		await expectHttp(
			h.service.submitStageResult(jobId, workerId, "vitals", broken),
			422,
			"invalid_result",
		);
		await expectHttp(
			h.service.submitStageResult(
				jobId,
				workerId,
				"vitals",
				stageResult("prepare"),
			),
			422,
			"stage_mismatch",
		);
		await expectHttp(
			h.service.submitStageResult(
				jobId,
				workerId,
				"speech",
				stageResult("speech"),
			),
			422,
			"stage_not_planned",
		);
		expect(await h.service.results(TEST_OWNER_ID, jobId)).toEqual([]);
	});

	it("rejects artifacts that do not exist or leave the stage directory with 422", async () => {
		const { jobId, videoId, workerId } = await h.startJob();
		await expectHttp(
			h.service.submitStageResult(
				jobId,
				workerId,
				"vitals",
				stageResult("vitals", { artifacts: [pulseArtifact] }),
			),
			422,
			"artifact_missing",
		);

		const traversal = stageResult("vitals", {
			artifacts: [{ ...pulseArtifact, path: "../prepare/quality.json" }],
		});
		await expectHttp(
			h.service.submitStageResult(jobId, workerId, "vitals", traversal),
			422,
		);

		// 他の段階のファイルや、外を指すリンク、ディレクトリは成果物にできない。
		await h.writeStageFile(videoId, jobId, "prepare", "quality.json");
		const outside = path.join(h.env.dataDir, "secret.txt");
		await fs.writeFile(outside, "secret");
		const stageDir = h.storage.stageDir(videoId, jobId, "vitals");
		await fs.mkdir(path.join(stageDir, "dir"), { recursive: true });
		await fs.symlink(outside, path.join(stageDir, "link.json"));
		for (const artifactPath of ["link.json", "dir"]) {
			await expectHttp(
				h.service.submitStageResult(
					jobId,
					workerId,
					"vitals",
					stageResult("vitals", {
						artifacts: [{ ...pulseArtifact, path: artifactPath }],
					}),
				),
				422,
				"artifact_missing",
			);
		}
		expect(artifactRows(jobId)).toEqual([]);
		expect(await h.service.results(TEST_OWNER_ID, jobId)).toEqual([]);
	});

	it("rejects other workers and finished jobs with 409, unknown jobs with 404", async () => {
		const { jobId, workerId } = await h.startJob();
		const result = stageResult("vitals");
		await expectHttp(
			h.service.submitStageResult(jobId, "intruder", "vitals", result),
			409,
			"not_owner",
		);
		await expectHttp(
			h.service.submitStageResult("missing", workerId, "vitals", result),
			404,
		);
		await h.service.complete(jobId, workerId, { status: "failed" });
		await expectHttp(
			h.service.submitStageResult(jobId, workerId, "vitals", result),
			409,
			"not_owner",
		);
	});

	it("keeps the start time reported by heartbeats", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.heartbeat(jobId, workerId, { stage: "vitals" });
		const startedAt = stageRow(jobId, "vitals")?.startedAt;
		h.clock.advance(10_000);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"vitals",
			stageResult("vitals"),
		);
		expect(stageRow(jobId, "vitals")?.startedAt).toEqual(startedAt);
		expect(stageRow(jobId, "vitals")?.finishedAt).toEqual(h.clock.now());
	});
});

describe("complete", () => {
	it("finishes a job whose prepare stage succeeded", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.submitStageResult(
			jobId,
			workerId,
			"prepare",
			stageResult("prepare"),
		);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"vitals",
			stageResult("vitals", {
				status: "skipped",
				reason: "low_quality",
				message: "暗い",
			}),
		);
		await h.service.submitStageResult(
			jobId,
			workerId,
			"report",
			stageResult("report"),
		);
		h.clock.advance(1000);
		await h.service.complete(jobId, workerId, { status: "succeeded" });
		const row = jobRow(jobId);
		expect(row).toMatchObject({
			status: "succeeded",
			error: null,
			leaseExpiresAt: null,
		});
		expect(row?.finishedAt).toEqual(h.clock.now());
	});

	it("turns success into failure when prepare is not ok", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.submitStageResult(
			jobId,
			workerId,
			"prepare",
			stageResult("prepare", {
				status: "failed",
				reason: "crashed",
				message: "x",
			}),
		);
		await h.service.complete(jobId, workerId, { status: "succeeded" });
		expect(jobRow(jobId)).toMatchObject({
			status: "failed",
			error: "prepare_failed",
		});
		const detail = await h.service.get(TEST_OWNER_ID, jobId);
		expect(detail.stages.map((s) => [s.stage, s.status, s.reason])).toEqual([
			["prepare", "failed", "crashed"],
			["vitals", "skipped", "dependency_failed"],
			["report", "skipped", "dependency_failed"],
		]);
	});

	it("fails with prepare_failed when no stage ran at all", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.complete(jobId, workerId, { status: "succeeded" });
		expect(jobRow(jobId)).toMatchObject({
			status: "failed",
			error: "prepare_failed",
		});
	});

	it("records failures and cancellations", async () => {
		const failed = await h.startJob(["vitals"], "w1");
		await h.service.complete(failed.jobId, "w1", {
			status: "failed",
			error: "runner crashed",
		});
		expect(jobRow(failed.jobId)).toMatchObject({
			status: "failed",
			error: "runner crashed",
		});

		const canceled = await h.startJob(["vitals"], "w2");
		await h.service.heartbeat(canceled.jobId, "w2", { stage: "prepare" });
		await h.service.complete(canceled.jobId, "w2", { status: "canceled" });
		expect(jobRow(canceled.jobId)?.status).toBe("canceled");
		const detail = await h.service.get(TEST_OWNER_ID, canceled.jobId);
		expect(detail.stages.map((s) => [s.status, s.reason])).toEqual([
			["skipped", "canceled"],
			["skipped", "canceled"],
			["skipped", "canceled"],
		]);
		// 実行中だった段階は、始まった時刻を残す。
		expect(detail.stages[0].startedAt).not.toBeNull();
	});

	it("rejects other workers, repeated completion and unknown jobs", async () => {
		const { jobId, workerId } = await h.startJob();
		await expectHttp(
			h.service.complete(jobId, "intruder", { status: "failed" }),
			409,
			"not_owner",
		);
		await expectHttp(
			h.service.complete("missing", workerId, { status: "failed" }),
			404,
		);
		await h.service.complete(jobId, workerId, { status: "failed" });
		await expectHttp(
			h.service.complete(jobId, workerId, { status: "succeeded" }),
			409,
			"not_owner",
		);
		expect(jobRow(jobId)?.status).toBe("failed");
	});

	it("cannot complete a job that is still queued", async () => {
		const videoId = await h.seedConsentedVideo();
		const job = await h.service.create(TEST_OWNER_ID, videoId, {});
		await expectHttp(
			h.service.complete(job.id, "w1", { status: "failed" }),
			409,
			"not_owner",
		);
	});
});

describe("cancel", () => {
	it("cancels a queued job at once and leaves its stages pending", async () => {
		const videoId = await h.seedConsentedVideo();
		const job = await h.service.create(TEST_OWNER_ID, videoId, {});
		h.clock.advance(1000);
		const canceled = await h.service.cancel(TEST_OWNER_ID, job.id);
		expect(canceled.status).toBe("canceled");
		expect(canceled.finishedAt).toBe(h.clock.now().toISOString());
		expect(canceled.stages.every((s) => s.status === "pending")).toBe(true);
		expect(await h.service.claim("w1")).toBeNull();
	});

	it("asks a running job to stop, and the next heartbeat says so", async () => {
		const { jobId, workerId } = await h.startJob();
		const requested = await h.service.cancel(TEST_OWNER_ID, jobId);
		expect(requested).toMatchObject({
			status: "running",
			cancelRequested: true,
			finishedAt: null,
		});
		expect(await h.service.heartbeat(jobId, workerId, {})).toEqual({
			cancelRequested: true,
		});
		await h.service.cancel(TEST_OWNER_ID, jobId);
		await h.service.complete(jobId, workerId, { status: "canceled" });
		expect((await h.service.get(TEST_OWNER_ID, jobId)).status).toBe("canceled");
	});

	it("rejects finished jobs with 409", async () => {
		const { jobId, workerId } = await h.startJob();
		await h.service.complete(jobId, workerId, { status: "failed" });
		await expectHttp(
			h.service.cancel(TEST_OWNER_ID, jobId),
			409,
			"already_finished",
		);
	});
});

describe("cancelAllForVideo / hasRunningForVideo", () => {
	it("cancels queued jobs and flags running ones", async () => {
		const queuedVideo = await h.seedConsentedVideo();
		const queued = await h.service.create(TEST_OWNER_ID, queuedVideo, {});
		await h.service.cancelAllForVideo(queuedVideo);
		expect(jobRow(queued.id)?.status).toBe("canceled");
		expect(await h.service.hasRunningForVideo(queuedVideo)).toBe(false);

		const { videoId, jobId, workerId } = await h.startJob();
		expect(await h.service.hasRunningForVideo(videoId)).toBe(true);
		await h.service.cancelAllForVideo(videoId);
		expect(jobRow(jobId)).toMatchObject({
			status: "running",
			cancelRequested: true,
		});
		expect(await h.service.heartbeat(jobId, workerId, {})).toEqual({
			cancelRequested: true,
		});

		// 他の動画のジョブには触れない。
		const other = await h.startJob(["vitals"], "w9");
		await h.service.cancelAllForVideo(videoId);
		expect(jobRow(other.jobId)?.cancelRequested).toBe(false);
		await h.service.cancelAllForVideo("00000000-0000-4000-8000-000000000000");
	});

	it("does not count a runner that disappeared as running", async () => {
		const { videoId, jobId } = await h.startJob();
		h.clock.advance(LEASE_MS + 1);
		expect(await h.service.hasRunningForVideo(videoId)).toBe(false);
		expect(jobRow(jobId)?.error).toBe("worker_lost");
	});
});

describe("subscribe", () => {
	it("notifies once on registration and once per update, until unsubscribed", async () => {
		const { jobId, workerId } = await h.startJob();
		const seen: JobDetail[] = [];
		const unsubscribe = await h.service.subscribe(TEST_OWNER_ID, jobId, (job) =>
			seen.push(job),
		);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ id: jobId, status: "running" });

		await h.service.heartbeat(jobId, workerId, {
			stage: "prepare",
			progress: 0.4,
		});
		expect(seen).toHaveLength(2);
		expect(seen[1].stages[0]).toMatchObject({
			status: "running",
			progress: 0.4,
		});

		await h.service.submitStageResult(
			jobId,
			workerId,
			"prepare",
			stageResult("prepare"),
		);
		expect(seen).toHaveLength(3);
		expect(seen[2].stages[0].status).toBe("ok");

		await h.service.cancel(TEST_OWNER_ID, jobId);
		expect(seen).toHaveLength(4);
		expect(seen[3].cancelRequested).toBe(true);

		await h.service.complete(jobId, workerId, { status: "canceled" });
		expect(seen).toHaveLength(5);
		expect(seen[4].status).toBe("canceled");

		unsubscribe();
		await h.service.get(TEST_OWNER_ID, jobId);
		await h.service.cancelAllForVideo(seen[4].videoId);
		expect(seen).toHaveLength(5);
	});

	it("does not notify other jobs' subscribers", async () => {
		const a = await h.startJob(["vitals"], "w1");
		const b = await h.startJob(["vitals"], "w2");
		const seenA = vi.fn();
		await h.service.subscribe(TEST_OWNER_ID, a.jobId, seenA);
		await h.service.heartbeat(b.jobId, "w2", { stage: "prepare" });
		expect(seenA).toHaveBeenCalledTimes(1);
	});

	it("notifies queue-to-running and cancel-by-erasure transitions", async () => {
		const videoId = await h.seedConsentedVideo();
		const job = await h.service.create(TEST_OWNER_ID, videoId, {});
		const seen: string[] = [];
		await h.service.subscribe(TEST_OWNER_ID, job.id, (j) =>
			seen.push(j.status),
		);
		await h.service.claim("w1");
		await h.service.cancelAllForVideo(videoId);
		expect(seen).toEqual(["queued", "running", "running"]);
	});

	it("does not leave a subscription behind when the first delivery throws", async () => {
		const { jobId } = await h.startJob();
		const failing = vi.fn(() => {
			throw new Error("listener failed");
		});
		await expect(
			h.service.subscribe(TEST_OWNER_ID, jobId, failing),
		).rejects.toThrow("listener failed");
		await h.service.cancel(TEST_OWNER_ID, jobId);
		expect(failing).toHaveBeenCalledTimes(1);
	});
});

describe("openArtifact", () => {
	async function withArtifact() {
		const started = await h.startJob();
		await h.writeStageFile(
			started.videoId,
			started.jobId,
			"vitals",
			"pulse.json",
			"0123456789",
		);
		await h.service.submitStageResult(
			started.jobId,
			started.workerId,
			"vitals",
			stageResult("vitals", { artifacts: [pulseArtifact] }),
		);
		return started;
	}

	it("returns registered files, with Range support", async () => {
		const { jobId, videoId } = await withArtifact();
		const full = await h.service.openArtifact(
			TEST_OWNER_ID,
			jobId,
			"vitals",
			"pulse.json",
		);
		expect(full.partial).toBe(false);
		expect(full.slice).toMatchObject({
			start: 0,
			end: 9,
			size: 10,
			mediaType: "application/json",
		});
		expect(await fs.readFile(full.slice.path, "utf8")).toBe("0123456789");
		expect(full.slice.path).toBe(
			await fs.realpath(
				path.join(h.storage.stageDir(videoId, jobId, "vitals"), "pulse.json"),
			),
		);

		const part = await h.service.openArtifact(
			TEST_OWNER_ID,
			jobId,
			"vitals",
			"pulse.json",
			"bytes=2-4",
		);
		expect(part.partial).toBe(true);
		expect(part.slice).toMatchObject({ start: 2, end: 4, size: 10 });
		await expectHttp(
			h.service.openArtifact(
				TEST_OWNER_ID,
				jobId,
				"vitals",
				"pulse.json",
				"bytes=50-",
			),
			416,
		);
	});

	it("returns 404 for paths that were never registered", async () => {
		const { jobId, videoId } = await withArtifact();
		await h.writeStageFile(videoId, jobId, "vitals", "unregistered.json");
		for (const [stage, relative] of [
			["vitals", "unregistered.json"],
			["vitals", "../vitals/pulse.json"],
			["vitals", "../prepare/quality.json"],
			["vitals", "/etc/passwd"],
			["prepare", "pulse.json"],
		] as const) {
			await expectHttp(
				h.service.openArtifact(TEST_OWNER_ID, jobId, stage, relative),
				404,
			);
		}
	});

	it("returns 404 when the registered file disappeared or was replaced by an outside link", async () => {
		const { jobId, videoId } = await withArtifact();
		const file = path.join(
			h.storage.stageDir(videoId, jobId, "vitals"),
			"pulse.json",
		);
		const outside = path.join(h.env.dataDir, "secret.txt");
		await fs.writeFile(outside, "secret");
		await fs.rm(file);
		await fs.symlink(outside, file);
		await expectHttp(
			h.service.openArtifact(TEST_OWNER_ID, jobId, "vitals", "pulse.json"),
			404,
		);
		await fs.rm(file);
		await expectHttp(
			h.service.openArtifact(TEST_OWNER_ID, jobId, "vitals", "pulse.json"),
			404,
		);
	});
});
