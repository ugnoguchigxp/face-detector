import { z } from "zod";
import { scopeSchema, subjectHintSchema } from "./consent.schema";
import { reasonCodeSchema, stageResultSchema } from "./stage-result.schema";
import { stageNameSchema } from "./stages";

// 解析ジョブ（契約 §4、§7、§8）。

export const jobStatusSchema = z.enum([
	"queued",
	"running",
	"succeeded",
	"failed",
	"canceled",
]);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const stageStatusSchema = z.enum([
	"pending",
	"running",
	"ok",
	"skipped",
	"failed",
]);
export type StageStatus = z.infer<typeof stageStatusSchema>;

export const languageSchema = z.enum(["auto", "ja", "en"]);
export type Language = z.infer<typeof languageSchema>;

export const jobSchema = z.object({
	id: z.string(),
	videoId: z.string(),
	scopes: z.array(scopeSchema),
	language: languageSchema,
	status: jobStatusSchema,
	error: z.string().nullable(),
	cancelRequested: z.boolean(),
	createdAt: z.string(),
	startedAt: z.string().nullable(),
	finishedAt: z.string().nullable(),
});
export type Job = z.infer<typeof jobSchema>;

export const jobStageSchema = z.object({
	stage: stageNameSchema,
	status: stageStatusSchema,
	progress: z.number().min(0).max(1),
	note: z.string().nullable(),
	reason: reasonCodeSchema.nullable(),
	message: z.string().nullable(),
	startedAt: z.string().nullable(),
	finishedAt: z.string().nullable(),
});
export type JobStage = z.infer<typeof jobStageSchema>;

export const jobDetailSchema = jobSchema.extend({
	stages: z.array(jobStageSchema),
});
export type JobDetail = z.infer<typeof jobDetailSchema>;

export const createJobInputSchema = z.object({
	scopes: z.array(scopeSchema).min(1).optional(),
	language: languageSchema.optional(),
	singleSpeakerConfirmed: z.literal(true).optional(),
});
export type CreateJobInput = z.infer<typeof createJobInputSchema>;

export const jobListResponseSchema = z.object({ jobs: z.array(jobSchema) });
export const jobDetailResponseSchema = z.object({ job: jobDetailSchema });
export const resultsResponseSchema = z.object({
	results: z.array(stageResultSchema),
});

// ランナー向け

export const claimedJobSchema = z.object({
	id: z.string(),
	videoId: z.string(),
	videoPath: z.string(),
	jobDir: z.string(),
	dataDir: z.string(),
	modelsDir: z.string(),
	scopes: z.array(scopeSchema),
	stages: z.array(stageNameSchema),
	subjectHint: subjectHintSchema.nullable(),
	language: languageSchema,
});
export type ClaimedJob = z.infer<typeof claimedJobSchema>;

export const manifestSchema = z.object({
	version: z.literal(1),
	jobId: z.string(),
	videoId: z.string(),
	videoPath: z.string(),
	jobDir: z.string(),
	dataDir: z.string(),
	modelsDir: z.string(),
	scopes: z.array(scopeSchema),
	stages: z.array(stageNameSchema),
	subjectHint: subjectHintSchema.nullable(),
	language: languageSchema,
});
export type Manifest = z.infer<typeof manifestSchema>;

export const claimInputSchema = z.object({ workerId: z.string().min(1) });
export const claimResponseSchema = z.object({ job: claimedJobSchema });
export const heartbeatInputSchema = z.object({
	workerId: z.string().min(1),
	stage: stageNameSchema.optional(),
	progress: z.number().min(0).max(1).optional(),
	note: z.string().max(200).optional(),
});
export const heartbeatResponseSchema = z.object({
	cancelRequested: z.boolean(),
});
export const stageResultInputSchema = z.object({
	workerId: z.string().min(1),
	result: z.unknown(),
});
export const completeInputSchema = z.object({
	workerId: z.string().min(1),
	status: z.enum(["succeeded", "failed", "canceled"]),
	error: z.string().max(2000).optional(),
});
export type CompleteInput = z.infer<typeof completeInputSchema>;
