import type {
	Job,
	JobDetail,
	JobStage,
	JobStatus,
	StageStatus,
} from "../../../shared/schemas/job.schema";
import type {
	ReasonCode,
	StageResult,
} from "../../../shared/schemas/stage-result.schema";
import type { StageName } from "../../../shared/schemas/stages";
import type { analysisJobs, jobStages } from "../../db/schema";

export type JobRow = typeof analysisJobs.$inferSelect;
export type StageRow = typeof jobStages.$inferSelect;

const iso = (value: Date | null): string | null =>
	value ? value.toISOString() : null;

export function toJob(row: JobRow): Job {
	return {
		id: row.id,
		videoId: row.videoId,
		scopes: row.scopes,
		language: row.language as Job["language"],
		status: row.status as JobStatus,
		error: row.error,
		cancelRequested: row.cancelRequested,
		createdAt: row.createdAt.toISOString(),
		startedAt: iso(row.startedAt),
		finishedAt: iso(row.finishedAt),
	};
}

export function toJobStage(row: StageRow): JobStage {
	return {
		stage: row.stage as StageName,
		status: row.status as StageStatus,
		progress: row.progress,
		note: row.note,
		reason: row.result?.reason ?? null,
		message: row.result?.message ?? null,
		startedAt: iso(row.startedAt),
		finishedAt: iso(row.finishedAt),
	};
}

export function toJobDetail(row: JobRow, stages: StageRow[]): JobDetail {
	return { ...toJob(row), stages: stages.map(toJobStage) };
}

export type CloseMode = "canceled" | "dependency_failed" | "worker_lost";

type CloseReason = Extract<
	ReasonCode,
	"canceled" | "dependency_failed" | "crashed"
>;

const CLOSE_MESSAGES: Record<CloseReason, string> = {
	canceled: "解析が取り消されたため、この段階は実行されませんでした。",
	dependency_failed:
		"前の段階が完了しなかったため、この段階は実行されませんでした。",
	crashed: "解析を実行していたプロセスが応答しなくなりました。",
};

/** 終了したジョブの中で、実行されなかった（または途中で止まった）段階の記録。 */
export function closedStage(
	mode: CloseMode,
	stage: StageName,
	rowStatus: StageStatus,
	startedAt: Date | null,
	at: Date,
): { status: "skipped" | "failed"; result: StageResult } {
	const lostWhileRunning = mode === "worker_lost" && rowStatus === "running";
	const reason: CloseReason = lostWhileRunning
		? "crashed"
		: mode === "worker_lost"
			? "dependency_failed"
			: mode;
	const status = lostWhileRunning ? "failed" : "skipped";
	const stamp = at.toISOString();
	return {
		status,
		result: {
			schemaVersion: 1,
			stage,
			status,
			reason,
			message: CLOSE_MESSAGES[reason],
			startedAt: (startedAt ?? at).toISOString(),
			finishedAt: stamp,
			models: [],
			metrics: [],
			segments: [],
			artifacts: [],
		},
	};
}
