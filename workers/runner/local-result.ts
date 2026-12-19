import {
	type ReasonCode,
	type StageResult,
	stageResultSchema,
} from "../../shared/schemas/stage-result.schema";
import type { StageName } from "../../shared/schemas/stages";

/**
 * ランナー自身が作る結果（skipped / failed）。
 * 自分で作る結果はすべてこの関数を通す（models・metrics・segments・artifacts は空）。
 */
export function makeLocalResult(input: {
	stage: StageName;
	status: "skipped" | "failed";
	reason: ReasonCode;
	message: string;
	startedAt: Date;
	finishedAt: Date;
}): StageResult {
	return stageResultSchema.parse({
		schemaVersion: 1,
		stage: input.stage,
		status: input.status,
		reason: input.reason,
		message: input.message,
		startedAt: input.startedAt.toISOString(),
		finishedAt: input.finishedAt.toISOString(),
		models: [],
		metrics: [],
		segments: [],
		artifacts: [],
	});
}
