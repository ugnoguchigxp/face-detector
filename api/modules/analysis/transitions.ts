import type { JobStatus } from "../../../shared/schemas/job.schema";

// ジョブの状態遷移（契約 §7）。許される遷移はこの表だけ。サービスは必ずここを通す。

export const JOB_EVENTS = [
	"claim",
	"reject_before_claim",
	"heartbeat",
	"request_cancel",
	"finish_succeeded",
	"finish_failed",
	"finish_canceled",
	"expire",
] as const;
export type JobEvent = (typeof JOB_EVENTS)[number];

export const TERMINAL_STATUSES: readonly JobStatus[] = [
	"succeeded",
	"failed",
	"canceled",
];

const TRANSITIONS: Record<JobStatus, Partial<Record<JobEvent, JobStatus>>> = {
	queued: {
		claim: "running",
		reject_before_claim: "failed",
		request_cancel: "canceled",
	},
	// running の request_cancel は状態を変えない（cancelRequested を立てるだけ）。
	running: {
		heartbeat: "running",
		request_cancel: "running",
		finish_succeeded: "succeeded",
		finish_failed: "failed",
		finish_canceled: "canceled",
		expire: "failed",
	},
	succeeded: {},
	failed: {},
	canceled: {},
};

/** 次の状態。許されない組み合わせは null。 */
export function nextJobStatus(
	status: JobStatus,
	event: JobEvent,
): JobStatus | null {
	return TRANSITIONS[status][event] ?? null;
}

/** from から to へ、いずれかの出来事で移れるか。 */
export function canTransition(from: JobStatus, to: JobStatus): boolean {
	return Object.values(TRANSITIONS[from]).includes(to);
}

export function isTerminal(status: JobStatus): boolean {
	return TERMINAL_STATUSES.includes(status);
}
