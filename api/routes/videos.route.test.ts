import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Consent } from "../../shared/schemas/consent.schema";
import type { Video } from "../../shared/schemas/video.schema";
import { HttpError } from "../app/http-error";
import type { ConsentService } from "../modules/consent/types";
import { createMediaService } from "../modules/media";
import type { MediaService } from "../modules/media/types";
import { createRouteTestApp } from "../test/route-app";
import { createTestDb, insertTestUser, TEST_OWNER_ID } from "../test/test-db";
import { createTestEnv } from "../test/test-env";
import { createVideosRoute } from "./videos.route";

const videoId = "11111111-1111-4111-8111-111111111111";
const video: Video = {
	id: videoId,
	originalName: "面談.mp4",
	mediaType: "video/mp4",
	sizeBytes: 10,
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
	createdAt: "2026-12-16T00:00:00.000Z",
};
const consent = { id: "c1", videoId } as Consent;

function setup(userId?: string | null) {
	const media = {
		list: vi.fn().mockResolvedValue([video]),
		get: vi.fn().mockResolvedValue(video),
		create: vi.fn().mockResolvedValue(video),
		openFile: vi.fn(),
		erase: vi.fn().mockResolvedValue(undefined),
	} satisfies MediaService;
	const consents = {
		policy: vi.fn(),
		get: vi.fn().mockResolvedValue(consent),
		grant: vi.fn(),
		attachEvidence: vi.fn(),
	} satisfies ConsentService;
	const app = createRouteTestApp(
		createVideosRoute({ media, consent: consents }),
		{ userId, basePath: "/videos" },
	);
	return { app, media, consents };
}

describe("videos route", () => {
	it("lists the owner's videos", async () => {
		const { app, media } = setup();
		const res = await app.request("/videos");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ videos: [video] });
		expect(media.list).toHaveBeenCalledWith(TEST_OWNER_ID);
	});

	it("rejects requests without a signed-in user", async () => {
		const { app } = setup(null);
		expect((await app.request("/videos")).status).toBe(401);
	});

	it("passes the raw upload to the media service", async () => {
		const { app, media } = setup();
		let received = "";
		media.create.mockImplementation(async (_owner, upload) => {
			received = await new Response(upload.stream).text();
			return video;
		});
		const res = await app.request("/videos", {
			method: "POST",
			headers: {
				"Content-Type": "video/mp4; codecs=avc1",
				"X-Filename": encodeURIComponent("面談.mp4"),
			},
			body: "bytes",
		});
		expect(res.status).toBe(201);
		expect(await res.json()).toEqual({ video });
		expect(received).toBe("bytes");
		expect(media.create).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			expect.objectContaining({ filename: "面談.mp4", mediaType: "video/mp4" }),
		);
	});

	it("validates the upload request format", async () => {
		const { app, media } = setup();
		const post = (headers: Record<string, string>, body?: string) =>
			app.request("/videos", { method: "POST", headers, body });
		expect((await post({ "Content-Type": "video/mp4" }, "x")).status).toBe(400);
		expect((await post({ "X-Filename": "%E0%A4%A" }, "x")).status).toBe(400);
		expect((await post({ "X-Filename": "a.mp4" })).status).toBe(400);
		expect(media.create).not.toHaveBeenCalled();

		const res = await post({ "X-Filename": "a.mp4" }, "x");
		expect(res.status).toBe(201);
	});

	it("returns the video with its consent", async () => {
		const { app, media, consents } = setup();
		const res = await app.request(`/videos/${videoId}`);
		expect(await res.json()).toEqual({ video, consent });
		expect(media.get).toHaveBeenCalledWith(TEST_OWNER_ID, videoId);
		expect(consents.get).toHaveBeenCalledWith(TEST_OWNER_ID, videoId);
	});

	it("hides other owners' videos", async () => {
		const { app, media } = setup();
		media.get.mockRejectedValue(new HttpError(404, "Not found"));
		const res = await app.request(`/videos/${videoId}`);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ message: "Not found" });
	});

	it("serves the file with range support", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-route-"));
		const filePath = path.join(dir, "source.mp4");
		await fs.writeFile(filePath, "0123456789");
		const { app, media } = setup();
		media.openFile.mockResolvedValue({
			slice: {
				path: filePath,
				start: 2,
				end: 5,
				size: 10,
				mediaType: "video/mp4",
			},
			partial: true,
		});
		const res = await app.request(`/videos/${videoId}/file`, {
			headers: { Range: "bytes=2-5" },
		});
		expect(res.status).toBe(206);
		expect(res.headers.get("Content-Range")).toBe("bytes 2-5/10");
		expect(await res.text()).toBe("2345");
		expect(media.openFile).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			videoId,
			"bytes=2-5",
		);
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("erases the video on delete", async () => {
		const { app, media } = setup();
		const res = await app.request(`/videos/${videoId}/delete`, {
			method: "POST",
		});
		expect(res.status).toBe(204);
		expect(media.erase).toHaveBeenCalledWith(
			TEST_OWNER_ID,
			videoId,
			"user_delete",
		);
	});
});

describe("videos route with the real media service", () => {
	function setupReal(
		options: { userId?: string | null; maxUploadBytes?: number } = {},
	) {
		const testDb = createTestDb();
		const { env, cleanup } = createTestEnv(
			options.maxUploadBytes ? { maxUploadBytes: options.maxUploadBytes } : {},
		);
		const media = createMediaService(
			{
				db: testDb.client,
				env,
				jobs: {
					cancelAllForVideo: async () => undefined,
					hasRunningForVideo: async () => false,
				},
			},
			{
				probe: async (filePath) => {
					if ((await fs.readFile(filePath, "utf8")).startsWith("novideo")) {
						throw new HttpError(422, "not_a_video");
					}
					return {
						durationSec: 2,
						fps: 30,
						width: 320,
						height: 240,
						hasAudio: true,
					};
				},
				log: () => undefined,
			},
		);
		const consents = {
			policy: vi.fn(),
			get: vi.fn().mockResolvedValue(null),
			grant: vi.fn(),
			attachEvidence: vi.fn(),
		} satisfies ConsentService;
		const app = createRouteTestApp(
			createVideosRoute({ media, consent: consents }),
			{ userId: options.userId, basePath: "/videos" },
		);
		return {
			app,
			env,
			testDb,
			insertUser: () => insertTestUser(testDb),
			cleanup: () => {
				testDb.close();
				cleanup();
			},
		};
	}

	const post = (
		app: ReturnType<typeof setupReal>["app"],
		body: string,
		contentType = "video/mp4",
	) =>
		app.request("/videos", {
			method: "POST",
			headers: {
				"Content-Type": contentType,
				"X-Filename": encodeURIComponent("面談.mp4"),
			},
			body,
		});

	it("requires a signed-in user for every endpoint", async () => {
		const ctx = setupReal({ userId: null });
		try {
			const id = "11111111-1111-4111-8111-111111111111";
			expect((await ctx.app.request("/videos")).status).toBe(401);
			expect((await post(ctx.app, "x")).status).toBe(401);
			expect((await ctx.app.request(`/videos/${id}`)).status).toBe(401);
			expect((await ctx.app.request(`/videos/${id}/file`)).status).toBe(401);
			expect(
				(await ctx.app.request(`/videos/${id}/delete`, { method: "POST" }))
					.status,
			).toBe(401);
		} finally {
			ctx.cleanup();
		}
	});

	it("uploads, lists, reads, ranges and deletes a video", async () => {
		const ctx = setupReal();
		try {
			await ctx.insertUser();
			const created = await post(ctx.app, "0123456789".repeat(20));
			expect(created.status).toBe(201);
			const { video } = (await created.json()) as { video: Video };
			expect(video).toMatchObject({
				originalName: "面談.mp4",
				mediaType: "video/mp4",
				sizeBytes: 200,
				durationSec: 2,
				fps: 30,
				hasAudio: true,
			});

			const list = await ctx.app.request("/videos");
			expect(await list.json()).toEqual({ videos: [video] });

			const detail = await ctx.app.request(`/videos/${video.id}`);
			expect(detail.status).toBe(200);
			expect(await detail.json()).toEqual({ video, consent: null });

			const whole = await ctx.app.request(`/videos/${video.id}/file`);
			expect(whole.status).toBe(200);
			expect((await whole.arrayBuffer()).byteLength).toBe(200);

			const part = await ctx.app.request(`/videos/${video.id}/file`, {
				headers: { Range: "bytes=0-99" },
			});
			expect(part.status).toBe(206);
			expect(part.headers.get("Content-Range")).toBe("bytes 0-99/200");
			expect((await part.arrayBuffer()).byteLength).toBe(100);

			const outside = await ctx.app.request(`/videos/${video.id}/file`, {
				headers: { Range: "bytes=500-600" },
			});
			expect(outside.status).toBe(416);

			const erased = await ctx.app.request(`/videos/${video.id}/delete`, {
				method: "POST",
			});
			expect(erased.status).toBe(204);
			expect((await ctx.app.request(`/videos/${video.id}`)).status).toBe(404);
			expect(
				await fs
					.stat(path.join(ctx.env.dataDir, "videos", video.id))
					.catch(() => null),
			).toBeNull();
		} finally {
			ctx.cleanup();
		}
	});

	it("returns the contract's error codes for bad uploads", async () => {
		const ctx = setupReal({ maxUploadBytes: 10 });
		try {
			await ctx.insertUser();
			const tooLarge = await post(ctx.app, "x".repeat(50));
			expect(tooLarge.status).toBe(413);
			expect(await tooLarge.json()).toEqual({ message: "too_large" });

			const wrongType = await post(ctx.app, "x", "image/png");
			expect(wrongType.status).toBe(415);
			expect(await wrongType.json()).toEqual({ message: "unsupported_type" });

			const notVideo = await post(ctx.app, "novideo");
			expect(notVideo.status).toBe(422);
			expect(await notVideo.json()).toEqual({ message: "not_a_video" });

			expect(await (await ctx.app.request("/videos")).json()).toEqual({
				videos: [],
			});
		} finally {
			ctx.cleanup();
		}
	});

	it("returns 404 for unknown videos", async () => {
		const ctx = setupReal();
		try {
			await ctx.insertUser();
			const id = "99999999-9999-4999-8999-999999999999";
			expect((await ctx.app.request(`/videos/${id}`)).status).toBe(404);
			expect((await ctx.app.request(`/videos/${id}/file`)).status).toBe(404);
			expect(
				(await ctx.app.request(`/videos/${id}/delete`, { method: "POST" }))
					.status,
			).toBe(404);
		} finally {
			ctx.cleanup();
		}
	});
});
