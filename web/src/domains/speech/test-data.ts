// 試験用: `fixtures/job-synthetic`（合成データ）の結果を読む。
import fs from "node:fs";
import path from "node:path";
import {
	type Metric,
	type Segment,
	type StageResult,
	stageResultSchema,
} from "@shared/schemas/stage-result.schema";
import type { StageName } from "@shared/schemas/stages";

const root = path.resolve("fixtures/job-synthetic/stages");

export function loadStage(stage: StageName): StageResult {
	return stageResultSchema.parse(
		JSON.parse(fs.readFileSync(path.join(root, stage, "result.json"), "utf8")),
	);
}

export function loadArtifact(stage: StageName, name: string): unknown {
	return JSON.parse(fs.readFileSync(path.join(root, stage, name), "utf8"));
}

export function segment(
	kind: Segment["kind"],
	t0: number,
	t1: number,
	label: string,
	confidence: number | null = 0.9,
): Segment {
	return { kind, t0, t1, label, confidence, data: {} };
}

/** 結果を複製して、指標や状態を差し替える。 */
export function withStage(
	result: StageResult,
	patch: Partial<StageResult>,
): StageResult {
	return { ...result, ...patch };
}

/** 指標を差し替える（無ければ追加）。 */
export function withMetric(
	result: StageResult,
	key: Metric["key"],
	patch: Partial<Metric>,
): StageResult {
	const base = result.metrics.find((m) => m.key === key);
	if (!base) throw new Error(`metric ${key} not found in ${result.stage}`);
	return {
		...result,
		metrics: result.metrics.map((m) => (m === base ? { ...m, ...patch } : m)),
	};
}

export function withoutMetric(
	result: StageResult,
	key: Metric["key"],
): StageResult {
	return { ...result, metrics: result.metrics.filter((m) => m.key !== key) };
}
