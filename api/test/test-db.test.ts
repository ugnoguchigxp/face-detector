import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { analysisJobs, consents, jobStages, videos } from "../db/schema";
import {
	createTestDb,
	insertTestUser,
	TEST_OWNER_ID,
	type TestDb,
} from "./test-db";
import { createTestEnv } from "./test-env";

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";

describe("test database", () => {
	let testDb: TestDb;

	beforeEach(async () => {
		testDb = createTestDb();
		await insertTestUser(testDb);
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
				createdAt: new Date("2026-12-16T00:00:00.000Z"),
			}),
		);
	});

	afterEach(() => testDb.close());

	it("round-trips typed columns through the migrated schema", async () => {
		await testDb.client.write.execute((db) =>
			db.insert(consents).values({
				id: "33333333-3333-4333-8333-333333333333",
				videoId,
				ownerId: TEST_OWNER_ID,
				policyVersion: "2026-12-v1",
				scopes: ["vitals", "speech"],
				method: "self",
				subjectHint: { t: 1, x: 0.5, y: 0.5 },
				grantedAt: new Date("2026-12-16T00:00:00.000Z"),
			}),
		);
		const [video] = await testDb.client.read
			.select()
			.from(videos)
			.where(eq(videos.id, videoId));
		expect(video.hasAudio).toBe(true);
		expect(video.durationSec).toBe(2.5);
		expect(video.createdAt).toEqual(new Date("2026-12-16T00:00:00.000Z"));
		const consent = await testDb.client.read.query.consents.findFirst({
			where: eq(consents.videoId, videoId),
		});
		expect(consent?.scopes).toEqual(["vitals", "speech"]);
		expect(consent?.subjectHint).toEqual({ t: 1, x: 0.5, y: 0.5 });
		expect(consent?.subjectName).toBeNull();
	});

	it("allows only one consent per video", async () => {
		const row = {
			videoId,
			ownerId: TEST_OWNER_ID,
			policyVersion: "v",
			scopes: ["vitals" as const],
			method: "self",
			grantedAt: new Date(),
		};
		await testDb.db.insert(consents).values({ ...row, id: "c1" });
		expect(() =>
			testDb.db
				.insert(consents)
				.values({ ...row, id: "c2" })
				.run(),
		).toThrow(/UNIQUE/);
	});

	it("cascades from the video and rolls back failed transactions", async () => {
		const insertJob = (db: TestDb["db"]) => {
			db.insert(analysisJobs)
				.values({
					id: jobId,
					videoId,
					ownerId: TEST_OWNER_ID,
					consentId: "c1",
					scopes: ["vitals"],
					language: "auto",
					status: "queued",
					createdAt: new Date(),
				})
				.run();
			db.insert(jobStages)
				.values({ jobId, stage: "prepare", position: 0, status: "pending" })
				.run();
		};

		await expect(
			testDb.client.write.execute((db) =>
				db.transaction((tx) => {
					insertJob(tx as unknown as TestDb["db"]);
					throw new Error("boom");
				}),
			),
		).rejects.toThrow("boom");
		expect(await testDb.client.read.select().from(analysisJobs)).toEqual([]);

		await testDb.client.write.execute((db) =>
			db.transaction((tx) => insertJob(tx as unknown as TestDb["db"])),
		);
		expect(await testDb.client.read.select().from(jobStages)).toHaveLength(1);

		await testDb.client.write.execute((db) =>
			db.delete(videos).where(eq(videos.id, videoId)),
		);
		expect(await testDb.client.read.select().from(analysisJobs)).toEqual([]);
		expect(await testDb.client.read.select().from(jobStages)).toEqual([]);
	});

	it("provides an isolated data directory", () => {
		const { env, cleanup } = createTestEnv({ maxVideoSeconds: 5 });
		expect(env.maxVideoSeconds).toBe(5);
		expect(env.dataDir).toContain("fd-data-");
		cleanup();
	});
});
