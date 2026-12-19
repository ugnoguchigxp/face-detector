import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../app/http-error";
import { analysisJobs, videos } from "../db/schema";
import {
	createTestDb,
	insertTestUser,
	OTHER_OWNER_ID,
	TEST_OWNER_ID,
	type TestDb,
} from "../test/test-db";
import { requireOwnedJob, requireOwnedVideo } from "./ownership";
import { assertStorageExt, createStorage } from "./storage";
import { writeStreamLimited } from "./upload";

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const missingId = "99999999-9999-4999-8999-999999999999";

async function statusOf(run: () => Promise<unknown>): Promise<number> {
	try {
		await run();
	} catch (error) {
		return error instanceof HttpError ? error.status : -1;
	}
	return 0;
}

describe("ownership", () => {
	let testDb: TestDb;

	beforeEach(async () => {
		testDb = createTestDb();
		await insertTestUser(testDb);
		const createdAt = new Date("2026-12-16T00:00:00.123Z");
		await testDb.client.write.execute((db) =>
			db.insert(videos).values({
				id: videoId,
				ownerId: TEST_OWNER_ID,
				originalName: "a.mp4",
				ext: "mp4",
				mediaType: "video/mp4",
				sizeBytes: 10,
				sha256: "0".repeat(64),
				durationSec: 2.5,
				fps: 30,
				width: 320,
				height: 240,
				hasAudio: true,
				createdAt,
			}),
		);
		await testDb.client.write.execute((db) =>
			db.insert(analysisJobs).values({
				id: jobId,
				videoId,
				ownerId: TEST_OWNER_ID,
				consentId: "33333333-3333-4333-8333-333333333333",
				scopes: ["vitals"],
				language: "auto",
				status: "queued",
				createdAt,
			}),
		);
	});

	afterEach(() => testDb.close());

	it("returns the owner's rows and keeps millisecond timestamps", async () => {
		const video = await requireOwnedVideo(
			testDb.client,
			TEST_OWNER_ID,
			videoId,
		);
		expect(video.id).toBe(videoId);
		expect(video.createdAt.toISOString()).toBe("2026-12-16T00:00:00.123Z");
		const job = await requireOwnedJob(testDb.client, TEST_OWNER_ID, jobId);
		expect(job.videoId).toBe(videoId);
	});

	it("answers 404 for other owners and for missing rows alike", async () => {
		const { client } = testDb;
		expect(
			await statusOf(() => requireOwnedVideo(client, OTHER_OWNER_ID, videoId)),
		).toBe(404);
		expect(
			await statusOf(() => requireOwnedVideo(client, TEST_OWNER_ID, missingId)),
		).toBe(404);
		expect(
			await statusOf(() => requireOwnedJob(client, OTHER_OWNER_ID, jobId)),
		).toBe(404);
		expect(
			await statusOf(() => requireOwnedJob(client, TEST_OWNER_ID, missingId)),
		).toBe(404);
	});
});

describe("storage extensions", () => {
	it("accepts only short lowercase alphanumeric extensions", () => {
		const storage = createStorage("/tmp/fd-data");
		expect(assertStorageExt("mp4")).toBe("mp4");
		for (const bad of ["", "MP4", "mp4/../../x", "a.b", "..", "toolongext"]) {
			expect(() => storage.sourcePath(videoId, bad)).toThrow();
			expect(() => storage.evidencePath(videoId, bad)).toThrow();
		}
	});
});

describe("limited upload", () => {
	let dir: string;
	const streamOf = (...chunks: string[]) =>
		new ReadableStream<Uint8Array>({
			start(controller) {
				for (const chunk of chunks) {
					controller.enqueue(new TextEncoder().encode(chunk));
				}
				controller.close();
			},
		});

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-upload-"));
	});
	afterEach(() => fs.rm(dir, { recursive: true, force: true }));

	it("writes the stream and reports its size and digest", async () => {
		const target = path.join(dir, "nested", "source.mp4");
		const written = await writeStreamLimited(streamOf("abc", "def"), target, 6);
		expect(written).toEqual({
			sizeBytes: 6,
			sha256:
				"bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721",
		});
		expect(await fs.readFile(target, "utf8")).toBe("abcdef");
	});

	it("removes the partial file when the limit is exceeded", async () => {
		const target = path.join(dir, "source.mp4");
		expect(
			await statusOf(() =>
				writeStreamLimited(streamOf("abc", "def"), target, 5),
			),
		).toBe(413);
		await expect(fs.stat(target)).rejects.toThrow();
	});

	it("removes the partial file when the stream fails, and never overwrites", async () => {
		const target = path.join(dir, "source.mp4");
		const broken = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(new Error("connection lost"));
			},
		});
		await expect(writeStreamLimited(broken, target, 10)).rejects.toThrow(
			"connection lost",
		);
		await expect(fs.stat(target)).rejects.toThrow();
		await fs.writeFile(target, "keep");
		await expect(
			writeStreamLimited(streamOf("x"), target, 10),
		).rejects.toThrow();
		expect(await fs.readFile(target, "utf8")).toBe("keep");
	});
});
