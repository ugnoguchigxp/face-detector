import { z } from "zod";
import { consentSchema } from "./consent.schema";

export const VIDEO_MEDIA_TYPES = [
	"video/mp4",
	"video/quicktime",
	"video/webm",
] as const;
export const EVIDENCE_MEDIA_TYPES = [
	"application/pdf",
	"image/jpeg",
	"image/png",
] as const;
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

export const videoSchema = z.object({
	id: z.string(),
	originalName: z.string(),
	mediaType: z.string(),
	sizeBytes: z.number(),
	durationSec: z.number(),
	fps: z.number(),
	width: z.number(),
	height: z.number(),
	hasAudio: z.boolean(),
	createdAt: z.string(),
});
export type Video = z.infer<typeof videoSchema>;

export const videoListResponseSchema = z.object({
	videos: z.array(videoSchema),
});
export const videoResponseSchema = z.object({ video: videoSchema });
export const videoDetailResponseSchema = z.object({
	video: videoSchema,
	consent: consentSchema.nullable(),
});
export type VideoDetailResponse = z.infer<typeof videoDetailResponseSchema>;
