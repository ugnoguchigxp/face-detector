import { z } from "zod";

// 前処理の出力（契約 §5）。

export const prepareMetaSchema = z.object({
	version: z.literal(1),
	durationSec: z.number(),
	frameCount: z.number().int(),
	fps: z.number(),
	width: z.number().int(),
	height: z.number().int(),
	hasAudio: z.boolean(),
	videoCodec: z.string(),
	bitrateKbps: z.number().nullable(),
	subjectPresentRatio: z.number(),
	faceCountMax: z.number().int(),
});
export type PrepareMeta = z.infer<typeof prepareMetaSchema>;

export const QUALITY_REASONS = [
	"no_face",
	"face_too_small",
	"too_dark",
	"too_bright",
	"too_much_motion",
	"low_fps",
] as const;
export const qualityReasonSchema = z.enum(QUALITY_REASONS);
export type QualityReason = z.infer<typeof qualityReasonSchema>;

export const qualitySchema = z.object({
	version: z.literal(1),
	segments: z.array(
		z.object({
			t0: z.number(),
			t1: z.number(),
			usable: z.boolean(),
			eyeDistancePx: z.number().nullable(),
			brightness: z.number().nullable(),
			motion: z.number().nullable(),
			reasons: z.array(qualityReasonSchema),
		}),
	),
});
export type Quality = z.infer<typeof qualitySchema>;

export const keyframesSchema = z.array(
	z.object({
		file: z.string(),
		t: z.number(),
		box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
	}),
);
export type Keyframes = z.infer<typeof keyframesSchema>;
