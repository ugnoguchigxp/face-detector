import { afterEach, describe, expect, it, vi } from "vitest";
import { CONSENT_POLICY } from "../../shared/consent-policy";
import type { Consent } from "../../shared/schemas/consent.schema";
import { videos } from "../db/schema";
import { createConsentService } from "../modules/consent";
import type { ConsentService } from "../modules/consent/types";
import type { MediaService } from "../modules/media/types";
import { createRouteTestApp } from "../test/route-app";
import {
	createTestDb,
	insertTestUser,
	OTHER_OWNER_ID,
	TEST_OWNER_ID,
} from "../test/test-db";
import { createTestEnv } from "../test/test-env";
import { createConsentsRoute } from "./consents.route";

const videoId = "11111111-1111-4111-8111-111111111111";
const consent = { id: "c1", videoId, scopes: ["vitals"] } as Consent;

function setup() {
	const consents = {
		policy: vi.fn().mockReturnValue(CONSENT_POLICY),
		get: vi.fn(),
		grant: vi.fn().mockResolvedValue(consent),
		attachEvidence: vi.fn().mockResolvedValue(consent),
	} satisfies ConsentService;
	const media = {
		list: vi.fn(),
		get: vi.fn(),
		create: vi.fn(),
		openFile: vi.fn(),
		erase: vi.fn().mockResolvedValue(undefined),
	} satisfies MediaService;
	const app = createRouteTestApp(
		createConsentsRoute({ consent: consents, media }),
	);
	return { app, consents, media };
}

const json = (body: unknown) => ({
	method: "POST",
	headers: { "Content-Type": "application/json" },
	body: JSON.stringify(body),
});

describe("consents route", () => {
	it("returns the consent policy", async () => {
		const { app } = setup();
		const res = await app.request("/consent-policy");
		expect(await res.json()).toEqual(CONSENT_POLICY);
	});

	it("records a consent", async () => {
		const { app, consents } = setup();
		const input = {
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals"],
			method: "self",
			attestedByOwner: true,
		};
		const res = await app.request(`/videos/${videoId}/consent`, json(input));
		expect(res.status).toBe(201);
		expect(await res.json()).toEqual({ consent });
		expect(consents.grant).toHaveBeenCalledWith(TEST_OWNER_ID, videoId, input);
	});

	it("rejects a consent without the owner's attestation", async () => {
		const { app, consents } = setup();
		const res = await app.request(
			`/videos/${videoId}/consent`,
			json({ policyVersion: "v", scopes: ["vitals"], method: "self" }),
		);
		expect(res.status).toBe(400);
		expect(consents.grant).not.toHaveBeenCalled();
	});

	it("attaches evidence from the raw body", async () => {
		const { app, consents } = setup();
		let received = "";
		consents.attachEvidence.mockImplementation(async (_o, _v, file) => {
			received = await new Response(file.stream).text();
			return consent;
		});
		const res = await app.request(`/videos/${videoId}/consent/evidence`, {
			method: "POST",
			headers: { "Content-Type": "application/pdf" },
			body: "%PDF",
		});
		expect(res.status).toBe(200);
		expect(received).toBe("%PDF");
		expect(consents.attachEvidence).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			videoId,
			expect.objectContaining({ mediaType: "application/pdf" }),
		);

		const empty = await app.request(`/videos/${videoId}/consent/evidence`, {
			method: "POST",
		});
		expect(empty.status).toBe(400);

		const untyped = await app.request(`/videos/${videoId}/consent/evidence`, {
			method: "POST",
			body: new Blob(["x"]),
		});
		expect(untyped.status).toBe(200);
		expect(consents.attachEvidence).toHaveBeenLastCalledWith(
			TEST_OWNER_ID,
			videoId,
			expect.objectContaining({ mediaType: "" }),
		);
	});

	it("erases the video when consent is withdrawn", async () => {
		const { app, media } = setup();
		const res = await app.request(`/videos/${videoId}/consent/withdraw`, {
			method: "POST",
		});
		expect(res.status).toBe(204);
		expect(media.erase).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			videoId,
			"consent_withdrawn",
		);
	});
});

describe("consents route with the real service", () => {
	const cleanups: Array<() => void> = [];
	afterEach(() => {
		for (const cleanup of cleanups.splice(0)) cleanup();
	});

	async function setupReal(userId: string | null = TEST_OWNER_ID) {
		const testDb = createTestDb();
		const { env, cleanup } = createTestEnv();
		cleanups.push(testDb.close, cleanup);
		await insertTestUser(testDb, TEST_OWNER_ID);
		await insertTestUser(testDb, OTHER_OWNER_ID);
		await testDb.db.insert(videos).values({
			id: videoId,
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
		const media = {
			list: vi.fn(),
			get: vi.fn(),
			create: vi.fn(),
			openFile: vi.fn(),
			erase: vi.fn().mockResolvedValue(undefined),
		} satisfies MediaService;
		const route = createConsentsRoute({
			consent: createConsentService({ db: testDb.client, env }),
			media,
		});
		return createRouteTestApp(route, { userId });
	}

	const grantBody = (overrides: Record<string, unknown> = {}) => ({
		policyVersion: CONSENT_POLICY.version,
		scopes: ["speech", "vitals"],
		method: "self",
		attestedByOwner: true,
		...overrides,
	});

	it("returns 401 for the consent routes without a login", async () => {
		const app = await setupReal(null);
		const res7 = await app.request(
			`/videos/${videoId}/consent`,
			json(grantBody()),
		);
		expect(res7.status).toBe(401);
		const res8 = await app.request(`/videos/${videoId}/consent/evidence`, {
			method: "POST",
			headers: { "Content-Type": "application/pdf" },
			body: "%PDF",
		});
		expect(res8.status).toBe(401);
		const res9 = await app.request(`/videos/${videoId}/consent/withdraw`, {
			method: "POST",
		});
		expect(res9.status).toBe(401);
	});

	it("grants a consent and attaches evidence", async () => {
		const app = await setupReal();
		const policy = await app.request("/consent-policy");
		expect(await policy.json()).toEqual(CONSENT_POLICY);

		const granted = await app.request(
			`/videos/${videoId}/consent`,
			json(grantBody()),
		);
		expect(granted.status).toBe(201);
		const body = (await granted.json()) as { consent: Consent };
		expect(body.consent.scopes).toEqual(["vitals", "speech"]);
		expect(body.consent.hasEvidence).toBe(false);

		const evidence = await app.request(`/videos/${videoId}/consent/evidence`, {
			method: "POST",
			headers: { "Content-Type": "application/pdf; charset=binary" },
			body: "%PDF",
		});
		expect(evidence.status).toBe(200);
		const after = (await evidence.json()) as { consent: Consent };
		expect(after.consent.hasEvidence).toBe(true);
	});

	it("maps rule violations to the contract status codes", async () => {
		const app = await setupReal();
		const post = (overrides: Record<string, unknown>) =>
			app.request(`/videos/${videoId}/consent`, json(grantBody(overrides)));

		const stale = await post({ policyVersion: "old" });
		expect(stale.status).toBe(422);
		expect(await stale.json()).toEqual({ message: "policy_version_mismatch" });
		expect((await post({ scopes: ["ethnicity"] })).status).toBe(422);
		expect((await post({ scopes: ["external_api"] })).status).toBe(422);
		expect((await post({ attestedByOwner: false })).status).toBe(400);

		expect((await post({})).status).toBe(201);
		const again = await post({});
		expect(again.status).toBe(409);
		expect(await again.json()).toEqual({ message: "consent_exists" });
	});

	it("returns 409, 415 and 404 for evidence problems", async () => {
		const app = await setupReal();
		const attach = (path: string, type: string) =>
			app.request(`${path}/consent/evidence`, {
				method: "POST",
				headers: { "Content-Type": type },
				body: "x",
			});
		const early = await attach(`/videos/${videoId}`, "application/pdf");
		expect(early.status).toBe(409);
		expect(await early.json()).toEqual({ message: "no_consent" });

		await app.request(`/videos/${videoId}/consent`, json(grantBody()));
		expect((await attach(`/videos/${videoId}`, "text/plain")).status).toBe(415);
		expect(
			(
				await attach(
					"/videos/99999999-9999-4999-8999-999999999999",
					"application/pdf",
				)
			).status,
		).toBe(404);
	});
});
