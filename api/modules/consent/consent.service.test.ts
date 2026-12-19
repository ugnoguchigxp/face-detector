import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONSENT_POLICY } from "../../../shared/consent-policy";
import type { ConsentGrantInput } from "../../../shared/schemas/consent.schema";
import { HttpError } from "../../app/http-error";
import { videos } from "../../db/schema";
import { createStorage } from "../../lib/storage";
import {
	createTestDb,
	insertTestUser,
	OTHER_OWNER_ID,
	TEST_OWNER_ID,
	type TestDb,
} from "../../test/test-db";
import { createTestEnv } from "../../test/test-env";
import { createConsentService, isUniqueViolation } from "./index";

const VIDEO_ID = "11111111-1111-4111-8111-111111111111";
const GRANTED_AT = new Date("2026-12-01T00:00:00.000Z");

const input = (overrides: Partial<ConsentGrantInput> = {}) =>
	({
		policyVersion: CONSENT_POLICY.version,
		scopes: ["vitals"],
		method: "self",
		attestedByOwner: true,
		...overrides,
	}) as ConsentGrantInput;

const streamOf = (data: string) =>
	new Response(data).body as ReadableStream<Uint8Array>;

async function statusOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		if (error instanceof HttpError) return `${error.status} ${error.message}`;
		throw error;
	}
	return "ok";
}

describe("ConsentService", () => {
	let testDb: TestDb;
	let cleanup: () => void;
	let dataDir: string;
	let service: ReturnType<typeof createConsentService>;

	beforeEach(async () => {
		testDb = createTestDb();
		const made = createTestEnv();
		cleanup = made.cleanup;
		dataDir = made.env.dataDir;
		await insertTestUser(testDb, TEST_OWNER_ID);
		await insertTestUser(testDb, OTHER_OWNER_ID);
		await testDb.db.insert(videos).values({
			id: VIDEO_ID,
			ownerId: TEST_OWNER_ID,
			originalName: "a.mp4",
			ext: "mp4",
			mediaType: "video/mp4",
			sizeBytes: 1,
			sha256: "x",
			durationSec: 1,
			fps: 30,
			width: 1,
			height: 1,
			hasAudio: true,
			createdAt: new Date(),
		});
		let seq = 0;
		service = createConsentService(
			{ db: testDb.client, env: made.env },
			{ now: () => GRANTED_AT, newId: () => `consent-${++seq}` },
		);
	});

	afterEach(() => {
		testDb.close();
		cleanup();
	});

	const consentDir = () => createStorage(dataDir).consentDir(VIDEO_ID);
	const filesInConsentDir = () =>
		existsSync(consentDir()) ? readdirSync(consentDir()).sort() : [];

	it("returns the policy as is", () => {
		expect(service.policy()).toBe(CONSENT_POLICY);
	});

	it("returns null before any consent is granted", async () => {
		expect(await service.get(TEST_OWNER_ID, VIDEO_ID)).toBeNull();
	});

	it("grants and returns the same consent with ordered scopes", async () => {
		const granted = await service.grant(
			TEST_OWNER_ID,
			VIDEO_ID,
			input({
				scopes: ["speech", "appearance", "vitals", "speech", "ethnicity"],
				subjectName: "Taro",
				subjectHint: { t: 1.5, x: 0.25, y: 0.5 },
				method: "written",
			}),
		);
		expect(granted).toEqual({
			id: "consent-1",
			videoId: VIDEO_ID,
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals", "appearance", "ethnicity", "speech"],
			method: "written",
			subjectName: "Taro",
			subjectHint: { t: 1.5, x: 0.25, y: 0.5 },
			hasEvidence: false,
			grantedAt: GRANTED_AT.toISOString(),
		});
		expect(await service.get(TEST_OWNER_ID, VIDEO_ID)).toEqual(granted);
	});

	it("stores optional fields as null", async () => {
		const granted = await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
		expect(granted.subjectName).toBeNull();
		expect(granted.subjectHint).toBeNull();
	});

	it("rejects inputs that violate the rules", async () => {
		const grant = (overrides: Partial<ConsentGrantInput>) =>
			statusOf(service.grant(TEST_OWNER_ID, VIDEO_ID, input(overrides)));
		expect(await grant({ policyVersion: "old" })).toBe(
			"422 policy_version_mismatch",
		);
		expect(await grant({ scopes: ["ethnicity"] })).toBe(
			"422 ethnicity_requires_appearance",
		);
		expect(await grant({ scopes: ["vitals", "external_api"] })).toBe(
			"422 external_api_unavailable",
		);
		expect(await service.get(TEST_OWNER_ID, VIDEO_ID)).toBeNull();
	});

	it("rejects a second consent for the same video", async () => {
		await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
		expect(
			await statusOf(service.grant(TEST_OWNER_ID, VIDEO_ID, input())),
		).toBe("409 consent_exists");
	});

	it("lets exactly one of two concurrent grants succeed", async () => {
		const results = await Promise.all([
			statusOf(service.grant(TEST_OWNER_ID, VIDEO_ID, input())),
			statusOf(service.grant(TEST_OWNER_ID, VIDEO_ID, input())),
		]);
		expect(results.filter((r) => r === "ok")).toHaveLength(1);
		expect(results.filter((r) => r === "409 consent_exists")).toHaveLength(1);
	});

	it("hides other owners' and missing videos behind 404", async () => {
		const missing = "22222222-2222-4222-8222-222222222222";
		const file = { mediaType: "application/pdf", stream: streamOf("x") };
		expect(await statusOf(service.get(OTHER_OWNER_ID, VIDEO_ID))).toBe(
			"404 Not found",
		);
		expect(
			await statusOf(service.grant(OTHER_OWNER_ID, VIDEO_ID, input())),
		).toBe("404 Not found");
		expect(
			await statusOf(service.attachEvidence(OTHER_OWNER_ID, VIDEO_ID, file)),
		).toBe("404 Not found");
		expect(await statusOf(service.get(TEST_OWNER_ID, missing))).toBe(
			"404 Not found",
		);
		expect(await service.get(TEST_OWNER_ID, VIDEO_ID)).toBeNull();
	});

	describe("attachEvidence", () => {
		it("requires an existing consent", async () => {
			const result = await statusOf(
				service.attachEvidence(TEST_OWNER_ID, VIDEO_ID, {
					mediaType: "application/pdf",
					stream: streamOf("x"),
				}),
			);
			expect(result).toBe("409 no_consent");
			expect(filesInConsentDir()).toEqual([]);
		});

		it("rejects unsupported media types", async () => {
			await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
			const result = await statusOf(
				service.attachEvidence(TEST_OWNER_ID, VIDEO_ID, {
					mediaType: "text/plain",
					stream: streamOf("x"),
				}),
			);
			expect(result).toBe("415 unsupported_media_type");
			expect(filesInConsentDir()).toEqual([]);
		});

		it("rejects bodies over 10MB and leaves no partial file", async () => {
			await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
			const result = await statusOf(
				service.attachEvidence(TEST_OWNER_ID, VIDEO_ID, {
					mediaType: "image/png",
					stream: streamOf("x".repeat(10 * 1024 * 1024 + 1)),
				}),
			);
			expect(result).toBe("413 too_large");
			expect(filesInConsentDir()).toEqual([]);
			expect((await service.get(TEST_OWNER_ID, VIDEO_ID))?.hasEvidence).toBe(
				false,
			);
		});

		it("stores the file and marks the consent as having evidence", async () => {
			await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
			const updated = await service.attachEvidence(TEST_OWNER_ID, VIDEO_ID, {
				mediaType: "application/pdf",
				stream: streamOf("%PDF-1"),
			});
			expect(updated.hasEvidence).toBe(true);
			expect(filesInConsentDir()).toEqual(["evidence.pdf"]);
			expect(
				readFileSync(path.join(consentDir(), "evidence.pdf"), "utf8"),
			).toBe("%PDF-1");
			expect((await service.get(TEST_OWNER_ID, VIDEO_ID))?.hasEvidence).toBe(
				true,
			);
		});

		it("replaces existing evidence, including one of another type", async () => {
			await service.grant(TEST_OWNER_ID, VIDEO_ID, input());
			const attach = (mediaType: string, body: string) =>
				service.attachEvidence(TEST_OWNER_ID, VIDEO_ID, {
					mediaType,
					stream: streamOf(body),
				});
			await attach("image/jpeg", "one");
			await attach("image/jpeg", "two");
			expect(filesInConsentDir()).toEqual(["evidence.jpg"]);
			expect(
				readFileSync(path.join(consentDir(), "evidence.jpg"), "utf8"),
			).toBe("two");
			await attach("image/png", "three");
			expect(filesInConsentDir()).toEqual(["evidence.png"]);
		});
	});
});

describe("isUniqueViolation", () => {
	it("recognizes SQLite unique constraint errors only", () => {
		expect(
			isUniqueViolation(
				new Error("UNIQUE constraint failed: consents.video_id"),
			),
		).toBe(true);
		expect(isUniqueViolation(new Error("boom"))).toBe(false);
		expect(isUniqueViolation("UNIQUE constraint failed")).toBe(false);
	});
});
