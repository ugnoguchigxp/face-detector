import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../app/http-error";
import type { StructuredLogRecord } from "../../app/structured-log";
import type { AppDatabaseClient } from "../../db";
import {
	analysisJobs,
	artifacts,
	consents,
	erasureLog,
	jobStages,
	videos,
} from "../../db/schema";
import { createStorage } from "../../lib/storage";
import {
	createTestDb,
	insertTestUser,
	OTHER_OWNER_ID,
	TEST_OWNER_ID,
	type TestDb,
} from "../../test/test-db";
import { createTestEnv } from "../../test/test-env";
import type { JobCanceller } from "../analysis/types";
import { createMediaService, type MediaServiceOptions } from "./index";
import type { ProbeResult } from "./probe";

const fixtureMp4 = path.resolve(
	import.meta.dirname,
	"../../../fixtures/video/testsrc-2s.mp4",
);

function hasFfprobe(): boolean {
	try {
		execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

const okProbe: ProbeResult = {
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
};

function streamOf(
	bytes: Uint8Array,
	chunkSize = 4,
): ReadableStream<Uint8Array> {
	let offset = 0;
	return new ReadableStream({
		pull(controller) {
			if (offset >= bytes.length) {
				controller.close();
				return;
			}
			controller.enqueue(bytes.slice(offset, offset + chunkSize));
			offset += chunkSize;
		},
	});
}

const textBytes = (text: string) => new TextEncoder().encode(text);

function idleJobs(): JobCanceller & {
	cancelAllForVideo: ReturnType<typeof vi.fn>;
	hasRunningForVideo: ReturnType<typeof vi.fn>;
} {
	return {
		cancelAllForVideo: vi.fn().mockResolvedValue(undefined),
		hasRunningForVideo: vi.fn().mockResolvedValue(false),
	};
}

async function exists(target: string): Promise<boolean> {
	return fs
		.stat(target)
		.then(() => true)
		.catch(() => false);
}

describe("media service", () => {
	let testDb: TestDb;
	let cleanupEnv: () => void;
	let dataDir: string;
	let envOverrides: Parameters<typeof createTestEnv>[0];
	let ids: string[];

	beforeEach(async () => {
		testDb = createTestDb();
		await insertTestUser(testDb);
		await insertTestUser(testDb, OTHER_OWNER_ID);
		envOverrides = {};
		ids = [];
	});
	afterEach(() => {
		testDb.close();
		cleanupEnv?.();
	});

	function setup(
		options: MediaServiceOptions = {},
		jobs: JobCanceller = idleJobs(),
		client: AppDatabaseClient = testDb.client,
	) {
		const { env, cleanup } = createTestEnv(envOverrides);
		cleanupEnv = cleanup;
		dataDir = env.dataDir;
		const storage = createStorage(env.dataDir);
		const service = createMediaService(
			{ db: client, env, jobs },
			{
				probe: async () => okProbe,
				log: () => undefined,
				newId: () => {
					const next = ids.shift();
					if (!next) return crypto.randomUUID();
					return next;
				},
				...options,
			},
		);
		return { service, storage, env, jobs };
	}

	const upload = (
		text = "video-bytes",
		mediaType = "video/mp4",
		filename = "面談.mp4",
	) => ({ filename, mediaType, stream: streamOf(textBytes(text)) });

	describe("create", () => {
		it("stores the stream, records the row and returns the video", async () => {
			const { service, storage } = setup({
				now: () => new Date("2026-12-16T00:00:00.000Z"),
			});
			const video = await service.create(TEST_OWNER_ID, upload("0123456789"));
			expect(video).toMatchObject({
				originalName: "面談.mp4",
				mediaType: "video/mp4",
				sizeBytes: 10,
				durationSec: 2,
				fps: 30,
				width: 320,
				height: 240,
				hasAudio: true,
				createdAt: "2026-12-16T00:00:00.000Z",
			});
			const stored = await fs.readFile(
				storage.sourcePath(video.id, "mp4"),
				"utf8",
			);
			expect(stored).toBe("0123456789");
			const rows = await testDb.db.select().from(videos);
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				id: video.id,
				ownerId: TEST_OWNER_ID,
				ext: "mp4",
				sha256:
					"84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882",
			});
		});

		it("uses the extension from the media type, not from the file name", async () => {
			const { service, storage } = setup();
			const video = await service.create(
				TEST_OWNER_ID,
				upload("x", "video/quicktime", "../../etc/passwd.sh"),
			);
			expect(await exists(storage.sourcePath(video.id, "mov"))).toBe(true);
			const webm = await service.create(
				TEST_OWNER_ID,
				upload("x", "video/webm"),
			);
			expect(await exists(storage.sourcePath(webm.id, "webm"))).toBe(true);
		});

		it("truncates very long original names", async () => {
			const { service } = setup();
			const video = await service.create(
				TEST_OWNER_ID,
				upload("x", "video/mp4", "a".repeat(400)),
			);
			expect(video.originalName).toHaveLength(255);
		});

		it("rejects unsupported media types with 415 and leaves nothing", async () => {
			const { service, storage } = setup();
			await expect(
				service.create(TEST_OWNER_ID, upload("x", "image/png")),
			).rejects.toMatchObject({ status: 415, message: "unsupported_type" });
			expect(await exists(path.join(dataDir, "videos"))).toBe(false);
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
			expect(storage.dataDir).toBe(path.resolve(dataDir));
		});

		it("rejects uploads over the limit with 413 and removes the directory", async () => {
			envOverrides = { maxUploadBytes: 5 };
			const probe = vi.fn();
			const { service } = setup({ probe });
			const id = "11111111-1111-4111-8111-111111111111";
			ids.push(id);
			await expect(
				service.create(TEST_OWNER_ID, upload("0123456789")),
			).rejects.toMatchObject({ status: 413, message: "too_large" });
			expect(await exists(path.join(dataDir, "videos", id))).toBe(false);
			expect(probe).not.toHaveBeenCalled();
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
		});

		it("rejects files that are not videos with 422 and removes the directory", async () => {
			const id = "22222222-2222-4222-8222-222222222222";
			ids.push(id);
			const { service } = setup({
				probe: async () => {
					throw new HttpError(422, "not_a_video");
				},
			});
			await expect(
				service.create(TEST_OWNER_ID, upload()),
			).rejects.toMatchObject({ status: 422, message: "not_a_video" });
			expect(await exists(path.join(dataDir, "videos", id))).toBe(false);
		});

		it("rejects videos longer than the limit with 422 and removes the directory", async () => {
			envOverrides = { maxVideoSeconds: 1 };
			const id = "33333333-3333-4333-8333-333333333333";
			ids.push(id);
			const { service } = setup();
			await expect(
				service.create(TEST_OWNER_ID, upload()),
			).rejects.toMatchObject({ status: 422, message: "too_long" });
			expect(await exists(path.join(dataDir, "videos", id))).toBe(false);
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
		});

		it("removes the directory when the row cannot be inserted", async () => {
			const id = "44444444-4444-4444-8444-444444444444";
			ids.push(id);
			const { service } = setup();
			await expect(service.create("missing-owner", upload())).rejects.toThrow();
			expect(await exists(path.join(dataDir, "videos", id))).toBe(false);
		});

		it.skipIf(!hasFfprobe())(
			"records the real probe result for the synthetic fixture",
			async () => {
				const { service } = setup({ probe: undefined });
				const bytes = new Uint8Array(await fs.readFile(fixtureMp4));
				const video = await service.create(TEST_OWNER_ID, {
					filename: "testsrc-2s.mp4",
					mediaType: "video/mp4",
					stream: streamOf(bytes, 4096),
				});
				expect(video.durationSec).toBeCloseTo(2, 1);
				expect(video.fps).toBe(30);
				expect(video.hasAudio).toBe(true);
				expect(video.sizeBytes).toBe(bytes.length);
				const row = (await testDb.db.select().from(videos))[0];
				expect(row.hasAudio).toBe(true);
			},
		);

		it.skipIf(!hasFfprobe())(
			"rejects a non-video body with the real ffprobe and leaves no directory",
			async () => {
				const { service } = setup({ probe: undefined });
				await expect(
					service.create(TEST_OWNER_ID, upload("not a video at all")),
				).rejects.toMatchObject({ status: 422, message: "not_a_video" });
				const entries = await fs.readdir(path.join(dataDir, "videos"));
				expect(entries).toEqual([]);
			},
		);
	});

	describe("list / get / openFile", () => {
		it("lists only the owner's videos, newest first", async () => {
			let tick = 0;
			const { service } = setup({
				now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)),
			});
			const first = await service.create(TEST_OWNER_ID, upload("a"));
			const second = await service.create(TEST_OWNER_ID, upload("b"));
			await service.create(OTHER_OWNER_ID, upload("c"));
			const list = await service.list(TEST_OWNER_ID);
			expect(list.map((video) => video.id)).toEqual([second.id, first.id]);
		});

		it("returns 404 for other owners' and missing videos", async () => {
			const { service } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			expect((await service.get(TEST_OWNER_ID, video.id)).id).toBe(video.id);
			const missing = "99999999-9999-4999-8999-999999999999";
			for (const call of [
				() => service.get(OTHER_OWNER_ID, video.id),
				() => service.get(TEST_OWNER_ID, missing),
				() => service.openFile(OTHER_OWNER_ID, video.id),
				() => service.erase(OTHER_OWNER_ID, video.id, "user_delete"),
			]) {
				await expect(call()).rejects.toMatchObject({ status: 404 });
			}
			expect(await service.get(TEST_OWNER_ID, video.id)).toBeTruthy();
		});

		it("serves the whole file, a range, and rejects an out-of-range request", async () => {
			const { service } = setup();
			const body = "x".repeat(300);
			const video = await service.create(TEST_OWNER_ID, upload(body));
			const whole = await service.openFile(TEST_OWNER_ID, video.id);
			expect(whole.partial).toBe(false);
			expect(whole.slice).toMatchObject({
				start: 0,
				end: 299,
				size: 300,
				mediaType: "video/mp4",
			});
			const part = await service.openFile(
				TEST_OWNER_ID,
				video.id,
				"bytes=0-99",
			);
			expect(part.partial).toBe(true);
			expect(part.slice.end - part.slice.start + 1).toBe(100);
			await expect(
				service.openFile(TEST_OWNER_ID, video.id, "bytes=300-400"),
			).rejects.toMatchObject({ status: 416 });
		});

		it("returns 404 when the file is gone and rethrows other file errors", async () => {
			const { service, storage } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			const source = storage.sourcePath(video.id, "mp4");
			await fs.rm(source);
			await expect(
				service.openFile(TEST_OWNER_ID, video.id),
			).rejects.toMatchObject({ status: 404 });
			// source を「ディレクトリの中」にして ENOTDIR を起こす
			await fs.rm(storage.videoRoot(video.id), { recursive: true });
			await fs.writeFile(storage.videoRoot(video.id), "file");
			await expect(
				service.openFile(TEST_OWNER_ID, video.id),
			).rejects.toMatchObject({ code: "ENOTDIR" });
		});
	});

	describe("erase", () => {
		async function seedFull(service: ReturnType<typeof setup>["service"]) {
			const video = await service.create(TEST_OWNER_ID, upload("abcdef"));
			const now = new Date();
			const jobId = "55555555-5555-4555-8555-555555555555";
			const consentId = "66666666-6666-4666-8666-666666666666";
			await testDb.db.insert(consents).values({
				id: consentId,
				videoId: video.id,
				ownerId: TEST_OWNER_ID,
				policyVersion: "v1",
				scopes: ["vitals"] as never,
				method: "self",
				subjectName: "山田 太郎",
				subjectHint: null,
				evidenceExt: null,
				grantedAt: now,
			});
			await testDb.db.insert(analysisJobs).values({
				id: jobId,
				videoId: video.id,
				ownerId: TEST_OWNER_ID,
				consentId,
				scopes: ["vitals"] as never,
				language: "ja",
				status: "succeeded",
				createdAt: now,
			});
			await testDb.db.insert(jobStages).values({
				jobId,
				stage: "prepare",
				position: 0,
				status: "ok",
				progress: 1,
			});
			await testDb.db.insert(artifacts).values({
				id: "77777777-7777-4777-8777-777777777777",
				jobId,
				stage: "prepare",
				kind: "json",
				name: "a",
				path: "a.json",
				mediaType: "application/json",
				sizeBytes: 1,
				description: "d",
			});
			return { video, now };
		}

		it("removes rows, files and logs one erasure without personal data", async () => {
			const jobs = idleJobs();
			const { service, storage } = setup({}, jobs);
			const { video, now } = await seedFull(service);
			await service.erase(TEST_OWNER_ID, video.id, "consent_withdrawn");

			expect(jobs.cancelAllForVideo).toHaveBeenCalledWith(video.id);
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
			expect(await testDb.db.select().from(consents)).toHaveLength(0);
			expect(await testDb.db.select().from(analysisJobs)).toHaveLength(0);
			expect(await testDb.db.select().from(jobStages)).toHaveLength(0);
			expect(await testDb.db.select().from(artifacts)).toHaveLength(0);
			expect(await exists(storage.videoRoot(video.id))).toBe(false);
			expect(await fs.readdir(storage.trashDir)).toEqual([]);

			const log = await testDb.db.select().from(erasureLog);
			expect(log).toHaveLength(1);
			expect(log[0]).toMatchObject({
				videoId: video.id,
				ownerId: TEST_OWNER_ID,
				reason: "consent_withdrawn",
				policyVersion: "v1",
				scopes: ["vitals"],
			});
			expect(log[0].grantedAt?.getTime()).toBe(now.getTime());
			const serialized = JSON.stringify(log[0]);
			expect(serialized).not.toContain("山田");
			expect(serialized).not.toContain("面談");
		});

		it("logs an erasure without consent details when no consent exists", async () => {
			const { service } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await service.erase(TEST_OWNER_ID, video.id, "user_delete");
			const log = await testDb.db.select().from(erasureLog);
			expect(log).toHaveLength(1);
			expect(log[0]).toMatchObject({
				reason: "user_delete",
				policyVersion: null,
				scopes: null,
				grantedAt: null,
			});
		});

		it("still deletes the row when the files are already gone", async () => {
			const { service, storage } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await fs.rm(storage.videoRoot(video.id), { recursive: true });
			await service.erase(TEST_OWNER_ID, video.id, "user_delete");
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
			expect(await testDb.db.select().from(erasureLog)).toHaveLength(1);
		});

		it("waits for a running job to stop, polling every 0.5 seconds", async () => {
			const jobs = idleJobs();
			jobs.hasRunningForVideo
				.mockResolvedValueOnce(true)
				.mockResolvedValueOnce(true)
				.mockResolvedValue(false);
			const sleep = vi.fn().mockResolvedValue(undefined);
			const { service } = setup({ sleep }, jobs);
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await service.erase(TEST_OWNER_ID, video.id, "user_delete");
			expect(sleep).toHaveBeenCalledTimes(2);
			expect(sleep).toHaveBeenCalledWith(500);
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
		});

		it("uses a real timer for the default sleep", async () => {
			const jobs = idleJobs();
			jobs.hasRunningForVideo
				.mockResolvedValueOnce(true)
				.mockResolvedValue(false);
			const { service } = setup({ sleep: undefined }, jobs);
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			const startedAt = Date.now();
			await service.erase(TEST_OWNER_ID, video.id, "user_delete");
			expect(Date.now() - startedAt).toBeGreaterThanOrEqual(450);
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
		});

		it("returns 409 and keeps everything while a job keeps running", async () => {
			const jobs = idleJobs();
			jobs.hasRunningForVideo.mockResolvedValue(true);
			const sleep = vi.fn().mockResolvedValue(undefined);
			const { service, storage } = setup({ sleep }, jobs);
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toMatchObject({ status: 409, message: "job_running" });
			expect(sleep).toHaveBeenCalledTimes(60);
			expect(await testDb.db.select().from(videos)).toHaveLength(1);
			expect(await exists(storage.sourcePath(video.id, "mp4"))).toBe(true);
			expect(await testDb.db.select().from(erasureLog)).toHaveLength(0);
		});

		it("restores the directory when the transaction fails", async () => {
			const { service, storage } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abcdef"));
			await testDb.db.run(
				(await import("drizzle-orm")).sql`DROP TABLE erasure_log`,
			);
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toThrow();
			expect(
				await fs.readFile(storage.sourcePath(video.id, "mp4"), "utf8"),
			).toBe("abcdef");
			expect(await testDb.db.select().from(videos)).toHaveLength(1);
			expect(await fs.readdir(storage.trashDir)).toEqual([]);
		});

		it("treats a video erased concurrently as 404 without restoring anything", async () => {
			const { service, storage } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			const results = await Promise.allSettled([
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			]);
			expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
			const failed = results.find((r) => r.status === "rejected");
			expect((failed as PromiseRejectedResult).reason).toMatchObject({
				status: 404,
			});
			expect(await testDb.db.select().from(erasureLog)).toHaveLength(1);
			expect(await exists(storage.videoRoot(video.id))).toBe(false);
		});

		it("does not restore the directory when another erase already committed", async () => {
			let armed = false;
			const wrapped: AppDatabaseClient = {
				read: testDb.client.read,
				write: {
					close: () => testDb.client.write.close(),
					execute: async (operation) => {
						if (armed) await testDb.db.delete(videos);
						return testDb.client.write.execute(operation);
					},
				},
			};
			const { service, storage } = setup({}, idleJobs(), wrapped);
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			armed = true;
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toMatchObject({ status: 404 });
			expect(await exists(storage.videoRoot(video.id))).toBe(false);
			expect(await fs.readdir(storage.trashDir)).toEqual([]);
		});

		it("logs a failed sweep and rethrows when the trash directory is unusable", async () => {
			const records: StructuredLogRecord[] = [];
			const { service, storage } = setup({ log: (r) => records.push(r) });
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await fs.writeFile(storage.trashDir, "not a directory");
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toBeTruthy();
			expect(records.map((r) => r.event)).toContain("media.trash_sweep_failed");
			expect(await testDb.db.select().from(videos)).toHaveLength(1);
			expect(await exists(storage.sourcePath(video.id, "mp4"))).toBe(true);
		});

		it("rethrows a rename failure that is not ENOENT and keeps the row", async () => {
			const erasedAt = new Date(1_800_000_000_000);
			let target = "";
			// 掃除の後・移動の前に、退避先を空でないディレクトリで塞ぐ。
			const jobs: JobCanceller = {
				cancelAllForVideo: async () => {
					await fs.mkdir(target, { recursive: true });
					await fs.writeFile(path.join(target, "occupied"), "x");
				},
				hasRunningForVideo: async () => false,
			};
			const { service, storage } = setup({ now: () => erasedAt }, jobs);
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			target = path.join(storage.trashDir, `${video.id}-${erasedAt.getTime()}`);
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toMatchObject({
				code: expect.stringMatching(/ENOTEMPTY|EEXIST/),
			});
			expect(await testDb.db.select().from(videos)).toHaveLength(1);
			expect(await exists(storage.sourcePath(video.id, "mp4"))).toBe(true);
			expect(await testDb.db.select().from(erasureLog)).toHaveLength(0);
		});

		it("does not let sweepTrash take a directory that is mid-erase", async () => {
			let mediaService: ReturnType<typeof setup>["service"] | undefined;
			let trashEntries: string[] = [];
			let armed = false;
			const wrapped: AppDatabaseClient = {
				read: testDb.client.read,
				write: {
					close: () => testDb.client.write.close(),
					execute: async (operation) => {
						if (armed) {
							await mediaService?.sweepTrash();
							trashEntries = await fs.readdir(trashDirOf());
						}
						return testDb.client.write.execute(operation);
					},
				},
			};
			const trashDirOf = () => path.join(path.resolve(dataDir), "trash");
			const { service, storage } = setup({}, idleJobs(), wrapped);
			mediaService = service;
			const video = await service.create(TEST_OWNER_ID, upload("abcdef"));
			await testDb.db.run(
				(await import("drizzle-orm")).sql`DROP TABLE erasure_log`,
			);
			armed = true;
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toThrow();
			expect(trashEntries).toHaveLength(1);
			expect(
				await fs.readFile(storage.sourcePath(video.id, "mp4"), "utf8"),
			).toBe("abcdef");
		});

		it("logs and throws when the moved directory cannot be removed, then sweeps it next time", async () => {
			const records: StructuredLogRecord[] = [];
			let trashDir = "";
			let lock = false;
			const wrapped: AppDatabaseClient = {
				read: testDb.client.read,
				write: {
					close: () => testDb.client.write.close(),
					execute: async (operation) => {
						const result = await testDb.client.write.execute(operation);
						// 確定の直後に退避先の親を書き込み不可にして、削除を失敗させる。
						if (lock) await fs.chmod(trashDir, 0o500);
						return result;
					},
				},
			};
			const { service, storage } = setup(
				{ log: (r) => records.push(r) },
				idleJobs(),
				wrapped,
			);
			trashDir = storage.trashDir;
			const first = await service.create(TEST_OWNER_ID, upload("abc"));
			const second = await service.create(TEST_OWNER_ID, upload("def"));
			lock = true;
			try {
				await expect(
					service.erase(TEST_OWNER_ID, first.id, "user_delete"),
				).rejects.toThrow("trash_cleanup_failed");
			} finally {
				lock = false;
				await fs.chmod(trashDir, 0o700);
			}
			expect(records.map((r) => r.event)).toContain(
				"media.trash_cleanup_failed",
			);
			// DB 上は消去済み。残りは次回の erase の最初に掃除される。
			const remaining = await testDb.db
				.select()
				.from(videos)
				.where(eq(videos.id, first.id));
			expect(remaining).toHaveLength(0);
			expect(await fs.readdir(trashDir)).toHaveLength(1);
			await service.erase(TEST_OWNER_ID, second.id, "user_delete");
			expect(await fs.readdir(trashDir)).toEqual([]);
		});

		it("removes what was written back into an erased video's directory, and nothing else", async () => {
			const { service, storage } = setup();
			const erased = await service.create(TEST_OWNER_ID, upload("abc"));
			await service.erase(TEST_OWNER_ID, erased.id, "user_delete");
			// 止まる途中だった解析段階が、消した場所に書き戻した状況。
			const leftover = path.join(storage.videoRoot(erased.id), "jobs", "j");
			await fs.mkdir(leftover, { recursive: true });
			await fs.writeFile(path.join(leftover, "keyframe.jpg"), "face");
			// 消去の記録に無いディレクトリには触れない。
			const unknown = path.join(storage.videosDir, "not-in-the-log");
			await fs.mkdir(unknown);
			const kept = await service.create(TEST_OWNER_ID, upload("abcd"));
			const next = await service.create(TEST_OWNER_ID, upload("abcde"));

			await service.erase(TEST_OWNER_ID, next.id, "user_delete");
			expect(await exists(storage.videoRoot(erased.id))).toBe(false);
			expect(await exists(unknown)).toBe(true);
			expect(await exists(storage.sourcePath(kept.id, "mp4"))).toBe(true);
		});

		it("removes files written into the directory between the move and the commit", async () => {
			let videoId = "";
			let root = "";
			let calls = 0;
			const { service, storage } = setup({
				newId: () => {
					calls += 1;
					if (calls > 1) {
						// 消去の途中（退避の後、DB の確定の前）に、証拠の添付が同じ場所へ書いた状況。
						mkdirSync(path.join(root, "consent"), { recursive: true });
						writeFileSync(path.join(root, "consent", "evidence.pdf"), "pdf");
					}
					return randomUUID();
				},
			});
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			videoId = video.id;
			root = storage.videoRoot(videoId);
			await service.erase(TEST_OWNER_ID, videoId, "consent_withdrawn");
			expect(calls).toBe(2);
			expect(await exists(root)).toBe(false);
		});

		it("still erases when the videos directory itself is gone", async () => {
			const { service, storage } = setup();
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await fs.rm(storage.videosDir, { recursive: true });
			await service.erase(TEST_OWNER_ID, video.id, "user_delete");
			expect(await testDb.db.select().from(videos)).toHaveLength(0);
		});

		it("logs a failed sweep when the videos directory is unusable", async () => {
			const records: StructuredLogRecord[] = [];
			const { service, storage } = setup({ log: (r) => records.push(r) });
			const video = await service.create(TEST_OWNER_ID, upload("abc"));
			await fs.rm(storage.videosDir, { recursive: true });
			await fs.writeFile(storage.videosDir, "not a directory");
			await expect(
				service.erase(TEST_OWNER_ID, video.id, "user_delete"),
			).rejects.toBeTruthy();
			expect(records.map((r) => r.event)).toContain("media.trash_sweep_failed");
			expect(await testDb.db.select().from(videos)).toHaveLength(1);
		});

		it("sweepTrash is a no-op without a trash directory and removes leftovers", async () => {
			const { service, storage } = setup();
			await service.sweepTrash();
			await fs.mkdir(path.join(storage.trashDir, "left-over"), {
				recursive: true,
			});
			await fs.writeFile(path.join(storage.trashDir, "left-over", "f"), "x");
			await service.sweepTrash();
			expect(await fs.readdir(storage.trashDir)).toEqual([]);
		});
	});
});
