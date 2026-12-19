import type { JobStage } from "@shared/schemas/job.schema";

type StageProgress = Pick<JobStage, "status" | "progress">;

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(1, Math.max(0, value));
}

/** 段階が終わっているか（成功・実行されなかった・失敗のいずれも「終わった」と数える）。 */
export function isFinishedStage(status: JobStage["status"]): boolean {
	return status === "ok" || status === "skipped" || status === "failed";
}

/**
 * 全体の進み具合（0〜1）。
 * （終了した段階の数 + 実行中の段階の progress）÷ 段階の総数。段階が無ければ 0。
 */
export function overallProgress(stages: readonly StageProgress[]): number {
	if (stages.length === 0) return 0;
	let done = 0;
	for (const stage of stages) {
		if (isFinishedStage(stage.status)) done += 1;
		else if (stage.status === "running") done += clamp01(stage.progress);
	}
	return clamp01(done / stages.length);
}

/** 0〜1 を 0〜100 の整数（%）にする。 */
export function toPercent(ratio: number): number {
	return Math.round(clamp01(ratio) * 100);
}
