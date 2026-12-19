import { z } from "zod";
import { stageNameSchema } from "./stages";

// 段階の結果（契約 §6）。登録表にない指標・区間・成果物は出せない。

export const REASON_CODES = [
	"scope_missing",
	"dependency_failed",
	"no_face",
	"subject_ambiguous",
	"no_audio",
	"no_speech",
	"too_short",
	"low_quality",
	"unsupported_language",
	"model_unavailable",
	"crashed",
	"timeout",
	"invalid_result",
	"canceled",
] as const;
export const reasonCodeSchema = z.enum(REASON_CODES);
export type ReasonCode = z.infer<typeof reasonCodeSchema>;

export const METRIC_KEYS = [
	"vitals.heart_rate",
	"vitals.hrv_rmssd",
	"vitals.resp_rate",
	"vitals.blink_rate",
	"vitals.perclos",
	"appearance.eye_color",
	"appearance.hair_color",
	"appearance.skin_tone",
	"appearance.dark_circle",
	"appearance.complexion_redness",
	"ethnicity.estimate",
	"expression.dominant",
	"expression.valence",
	"expression.arousal",
	"speech.language",
	"speech.speech_ratio",
	"speech.word_count",
	"speech.speech_rate",
	"voice.pitch_mean",
	"voice.pause_ratio",
	"voice.emotion_dominant",
	"lipsync.av_offset",
	"lipsync.sync_confidence",
	"lipsync.subject_speaking_ratio",
	"lipsync.vsr_state",
	"faceparts.face_shape",
	"faceparts.frames_used",
	"report.finding_count",
] as const;
export const metricKeySchema = z.enum(METRIC_KEYS);
export type MetricKey = z.infer<typeof metricKeySchema>;

export const UNITS = [
	"bpm",
	"ms",
	"breaths_per_min",
	"per_min",
	"ratio",
	"category",
	"monk_scale",
	"delta_l",
	"lab_a",
	"score",
	"count",
	"words_per_min",
	"chars_per_min",
	"hz",
] as const;
export const unitSchema = z.enum(UNITS);
export type Unit = z.infer<typeof unitSchema>;

/** 指標ごとの単位（契約 §6 の表）。 */
export const METRIC_UNITS: Record<MetricKey, readonly Unit[]> = {
	"vitals.heart_rate": ["bpm"],
	"vitals.hrv_rmssd": ["ms"],
	"vitals.resp_rate": ["breaths_per_min"],
	"vitals.blink_rate": ["per_min"],
	"vitals.perclos": ["ratio"],
	"appearance.eye_color": ["category"],
	"appearance.hair_color": ["category"],
	"appearance.skin_tone": ["monk_scale"],
	"appearance.dark_circle": ["delta_l"],
	"appearance.complexion_redness": ["lab_a"],
	"ethnicity.estimate": ["category"],
	"expression.dominant": ["category"],
	"expression.valence": ["score"],
	"expression.arousal": ["score"],
	"speech.language": ["category"],
	"speech.speech_ratio": ["ratio"],
	"speech.word_count": ["count"],
	"speech.speech_rate": ["words_per_min", "chars_per_min"],
	"voice.pitch_mean": ["hz"],
	"voice.pause_ratio": ["ratio"],
	"voice.emotion_dominant": ["category"],
	"lipsync.av_offset": ["ms"],
	"lipsync.sync_confidence": ["score"],
	"lipsync.subject_speaking_ratio": ["ratio"],
	"lipsync.vsr_state": ["category"],
	"faceparts.face_shape": ["category"],
	"faceparts.frames_used": ["count"],
	"report.finding_count": ["count"],
};

export const SEGMENT_KINDS = [
	"prepare.unusable",
	"speech.utterance",
	"speech.word",
	"expression.episode",
	"voice.emotion",
	"lipsync.speaking",
	"lipsync.utterance",
] as const;
export const segmentKindSchema = z.enum(SEGMENT_KINDS);
export type SegmentKind = z.infer<typeof segmentKindSchema>;

export const ARTIFACT_KINDS = [
	"timeseries",
	"image",
	"report",
	"json",
	"text",
] as const;
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const ARTIFACT_NAMES = [
	"prepare.quality",
	"prepare.track_overlay",
	"vitals.pulse_wave",
	"vitals.heart_rate",
	"vitals.resp_wave",
	"vitals.roi_overlay",
	"appearance.roi_overlay",
	"appearance.swatches",
	"expression.au",
	"expression.valence_arousal",
	"voice.pitch",
	"lipsync.mouth_audio",
	"faceparts.spec",
	"faceparts.brief",
	"faceparts.overlay",
	"faceparts.reference_front",
	"faceparts.reference_side",
	"report.report",
] as const;
export const artifactNameSchema = z.enum(ARTIFACT_NAMES);
export type ArtifactName = z.infer<typeof artifactNameSchema>;

/** 成果物ごとの種類（契約 §6 の表）。 */
export const ARTIFACT_KIND_BY_NAME: Record<ArtifactName, ArtifactKind> = {
	"prepare.quality": "json",
	"prepare.track_overlay": "image",
	"vitals.pulse_wave": "timeseries",
	"vitals.heart_rate": "timeseries",
	"vitals.resp_wave": "timeseries",
	"vitals.roi_overlay": "image",
	"appearance.roi_overlay": "image",
	"appearance.swatches": "image",
	"expression.au": "timeseries",
	"expression.valence_arousal": "timeseries",
	"voice.pitch": "timeseries",
	"lipsync.mouth_audio": "timeseries",
	"faceparts.spec": "json",
	"faceparts.brief": "text",
	"faceparts.overlay": "image",
	"faceparts.reference_front": "image",
	"faceparts.reference_side": "image",
	"report.report": "report",
};

const timeWindowSchema = z.object({ t0: z.number(), t1: z.number() });

export const metricSchema = z.object({
	key: metricKeySchema,
	value: z.union([z.number(), z.string()]).nullable(),
	unit: unitSchema,
	confidence: z.number().min(0).max(1).nullable(),
	window: timeWindowSchema.nullable(),
	method: z.string(),
	quality: z.object({
		usableRatio: z.number().min(0).max(1).nullable(),
		notes: z.array(z.string()),
	}),
	detail: z.record(z.string(), z.unknown()),
});
export type Metric = z.infer<typeof metricSchema>;

export const segmentSchema = z.object({
	kind: segmentKindSchema,
	t0: z.number(),
	t1: z.number(),
	label: z.string(),
	confidence: z.number().min(0).max(1).nullable(),
	data: z.record(z.string(), z.unknown()),
});
export type Segment = z.infer<typeof segmentSchema>;

/** 段階のディレクトリからの相対パス。絶対パスと、".." "." 空の要素を含むものは不可。 */
export const artifactPathSchema = z
	.string()
	.min(1)
	.refine(
		(value) =>
			!value.startsWith("/") &&
			!value.includes("\\") &&
			!value
				.split("/")
				.some((part) => part === ".." || part === "." || part === ""),
		"path must be relative and stay inside the stage directory",
	);

export const artifactSchema = z.object({
	kind: artifactKindSchema,
	name: artifactNameSchema,
	path: artifactPathSchema,
	// 応答の Content-Type にそのまま使う。
	mediaType: z
		.string()
		.regex(/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+(; charset=[A-Za-z0-9-]+)?$/),
	description: z.string(),
});
export type Artifact = z.infer<typeof artifactSchema>;

export const stageResultStatusSchema = z.enum(["ok", "skipped", "failed"]);

export const stageResultSchema = z
	.object({
		schemaVersion: z.literal(1),
		stage: stageNameSchema,
		status: stageResultStatusSchema,
		reason: reasonCodeSchema.nullable(),
		message: z.string().nullable(),
		startedAt: z.string(),
		finishedAt: z.string(),
		models: z.array(
			z.object({
				name: z.string(),
				version: z.string(),
				license: z.string(),
				source: z.string(),
			}),
		),
		metrics: z.array(metricSchema),
		segments: z.array(segmentSchema),
		artifacts: z.array(artifactSchema),
	})
	.superRefine((result, ctx) => {
		// JSON Schema では表せない規則。Python 側は StageContext が同じ規則を検査する。
		const prefix = `${result.stage}.`;
		const issue = (path: (string | number)[], message: string) =>
			ctx.addIssue({ code: "custom", path, message });
		if ((result.status === "ok") !== (result.reason === null)) {
			issue(["reason"], "reason must be null for ok, and set otherwise");
		}
		result.metrics.forEach((metric, index) => {
			if (!metric.key.startsWith(prefix)) {
				issue(["metrics", index, "key"], "metric belongs to another stage");
			}
			if (!METRIC_UNITS[metric.key].includes(metric.unit)) {
				issue(["metrics", index, "unit"], "unit does not match the metric");
			}
		});
		result.segments.forEach((segment, index) => {
			if (!segment.kind.startsWith(prefix)) {
				issue(["segments", index, "kind"], "segment belongs to another stage");
			}
		});
		result.artifacts.forEach((artifact, index) => {
			if (!artifact.name.startsWith(prefix)) {
				issue(
					["artifacts", index, "name"],
					"artifact belongs to another stage",
				);
			}
			if (ARTIFACT_KIND_BY_NAME[artifact.name] !== artifact.kind) {
				issue(["artifacts", index, "kind"], "kind does not match the artifact");
			}
		});
	});
export type StageResult = z.infer<typeof stageResultSchema>;

export const timeseriesSchema = z.object({
	version: z.literal(1),
	name: z.string(),
	unit: z.string(),
	t: z.array(z.number()),
	series: z.record(z.string(), z.array(z.number().nullable())),
});
export type Timeseries = z.infer<typeof timeseriesSchema>;
