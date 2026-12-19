import { Hono } from "hono";
import type { z } from "zod";
import type {
	videoDetailResponseSchema,
	videoListResponseSchema,
	videoResponseSchema,
} from "../../shared/schemas/video.schema";
import { HttpError } from "../app/http-error";
import { fileResponse } from "../lib/files";
import { getAuthContextUser } from "../modules/auth/context";
import type { ConsentService } from "../modules/consent/types";
import type { MediaService } from "../modules/media/types";

type VideosRouteDeps = { media: MediaService; consent: ConsentService };

function readFilename(header: string | undefined): string {
	if (!header) throw new HttpError(400, "X-Filename header is required");
	try {
		return decodeURIComponent(header);
	} catch {
		throw new HttpError(400, "X-Filename header is malformed");
	}
}

/** 契約 §8 の 1〜5 番。 */
export function createVideosRoute(deps: VideosRouteDeps) {
	return new Hono()
		.get("/", async (c) => {
			const user = getAuthContextUser(c);
			const videos = await deps.media.list(user.userId);
			return c.json({ videos } satisfies z.infer<
				typeof videoListResponseSchema
			>);
		})
		.post("/", async (c) => {
			const user = getAuthContextUser(c);
			const filename = readFilename(c.req.header("X-Filename"));
			const stream = c.req.raw.body;
			if (!stream) throw new HttpError(400, "Request body is required");
			const video = await deps.media.create(user.userId, {
				filename,
				mediaType: (c.req.header("Content-Type") ?? "").split(";")[0].trim(),
				stream,
			});
			return c.json(
				{ video } satisfies z.infer<typeof videoResponseSchema>,
				201,
			);
		})
		.get("/:videoId", async (c) => {
			const user = getAuthContextUser(c);
			const videoId = c.req.param("videoId");
			const video = await deps.media.get(user.userId, videoId);
			const consent = await deps.consent.get(user.userId, videoId);
			return c.json({ video, consent } satisfies z.infer<
				typeof videoDetailResponseSchema
			>);
		})
		.get("/:videoId/file", async (c) => {
			const user = getAuthContextUser(c);
			const { slice, partial } = await deps.media.openFile(
				user.userId,
				c.req.param("videoId"),
				c.req.header("Range"),
			);
			return fileResponse(slice, partial);
		})
		.post("/:videoId/delete", async (c) => {
			const user = getAuthContextUser(c);
			await deps.media.erase(
				user.userId,
				c.req.param("videoId"),
				"user_delete",
			);
			return c.body(null, 204);
		});
}
