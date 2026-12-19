import { z } from "zod";

// 顔パーツの詳細分析（契約 §10）。left / right は対象者自身の左右。

export const measureSchema = z.object({
	value: z.number().nullable(),
	unit: z.enum(["mm", "deg", "ratio"]),
	confidence: z.number().min(0).max(1),
	sd: z.number().nullable(),
});
export type Measure = z.infer<typeof measureSchema>;

/** [x, y, z] mm。原点は両瞳孔の中点、+x は対象者の左、+y は上、+z は前方。 */
export const pointSchema = z.tuple([z.number(), z.number(), z.number()]);

export const KEYPOINT_NAMES = [
	"pupil_l",
	"pupil_r",
	"eye_inner_l",
	"eye_inner_r",
	"eye_outer_l",
	"eye_outer_r",
	"eye_top_l",
	"eye_top_r",
	"eye_bottom_l",
	"eye_bottom_r",
	"brow_inner_l",
	"brow_inner_r",
	"brow_peak_l",
	"brow_peak_r",
	"brow_outer_l",
	"brow_outer_r",
	"nasion",
	"nose_tip",
	"subnasale",
	"alar_l",
	"alar_r",
	"mouth_corner_l",
	"mouth_corner_r",
	"lip_top",
	"stomion",
	"lip_bottom",
	"chin_tip",
	"jaw_angle_l",
	"jaw_angle_r",
	"cheek_l",
	"cheek_r",
	"forehead_top",
] as const;
export const keypointNameSchema = z.enum(KEYPOINT_NAMES);
export type KeypointName = z.infer<typeof keypointNameSchema>;

export const FACE_SHAPES = [
	"oval",
	"round",
	"square",
	"heart",
	"long",
] as const;
export const faceShapeSchema = z.enum(FACE_SHAPES);
export type FaceShape = z.infer<typeof faceShapeSchema>;

export const eyeSchema = z.object({
	width: measureSchema,
	openHeight: measureSchema,
	tiltDeg: measureSchema,
	irisVisibleRatio: measureSchema,
});

export const browSchema = z.object({
	length: measureSchema,
	archHeight: measureSchema,
	tiltDeg: measureSchema,
	toEyeDistance: measureSchema,
});

export const FACEPARTS_COORDINATE_SYSTEM =
	"origin=pupil_midpoint; +x=subject_left; +y=up; +z=forward; unit=mm";

export const facePartsSpecSchema = z.object({
	version: z.literal(1),
	coordinateSystem: z.literal(FACEPARTS_COORDINATE_SYSTEM),
	scale: z.object({
		method: z.literal("iris_diameter"),
		irisDiameterMm: z.literal(11.7),
		mmPerPixel: z.number(),
		confidence: z.number().min(0).max(1),
	}),
	frames: z.object({
		used: z.number().int(),
		yawRangeDeg: z.tuple([z.number(), z.number()]),
		pitchRangeDeg: z.tuple([z.number(), z.number()]),
	}),
	keypoints: z.record(keypointNameSchema, pointSchema),
	face: z.object({
		height: measureSchema,
		width: measureSchema,
		jawWidth: measureSchema,
		chinWidth: measureSchema,
		widthToHeight: measureSchema,
		thirds: z.object({
			upper: measureSchema,
			middle: measureSchema,
			lower: measureSchema,
		}),
		shape: faceShapeSchema,
	}),
	eyes: z.object({
		interpupillary: measureSchema,
		innerDistance: measureSchema,
		outerDistance: measureSchema,
		left: eyeSchema,
		right: eyeSchema,
	}),
	brows: z.object({ left: browSchema, right: browSchema }),
	nose: z.object({
		length: measureSchema,
		width: measureSchema,
		bridgeWidth: measureSchema,
		tipProjection: measureSchema,
	}),
	mouth: z.object({
		width: measureSchema,
		upperLipHeight: measureSchema,
		lowerLipHeight: measureSchema,
		philtrum: measureSchema,
		cornerTiltDeg: measureSchema,
	}),
	jaw: z.object({
		angleDeg: measureSchema,
		chinHeight: measureSchema,
		chinProjection: measureSchema,
	}),
	asymmetry: z.object({
		eyeHeightDiff: measureSchema,
		browHeightDiff: measureSchema,
		mouthCornerDiff: measureSchema,
		noseDeviation: measureSchema,
	}),
	colors: z.object({
		skin: z.string().nullable(),
		hair: z.string().nullable(),
		iris: z.string().nullable(),
		lip: z.string().nullable(),
	}),
	notes: z.array(z.string()),
});
export type FacePartsSpec = z.infer<typeof facePartsSpecSchema>;
