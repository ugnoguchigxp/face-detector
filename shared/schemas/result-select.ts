import type {
	Artifact,
	ArtifactName,
	Metric,
	MetricKey,
	Segment,
	SegmentKind,
	StageResult,
} from "./stage-result.schema";
import type { StageName } from "./stages";

// 結果から値を取り出す関数（契約 §9）。

export function stageStatus(
	results: readonly StageResult[],
	stage: StageName,
): StageResult | null {
	return results.find((result) => result.stage === stage) ?? null;
}

export function findMetric(
	results: readonly StageResult[],
	key: MetricKey,
): Metric | null {
	for (const result of results) {
		const metric = result.metrics.find((item) => item.key === key);
		if (metric) return metric;
	}
	return null;
}

export function segmentsOf(
	results: readonly StageResult[],
	kind: SegmentKind,
): Segment[] {
	return results
		.flatMap((result) => result.segments)
		.filter((segment) => segment.kind === kind)
		.sort((a, b) => a.t0 - b.t0);
}

export function findArtifact(
	results: readonly StageResult[],
	name: ArtifactName,
): { stage: StageName; artifact: Artifact } | null {
	for (const result of results) {
		const artifact = result.artifacts.find((item) => item.name === name);
		if (artifact) return { stage: result.stage, artifact };
	}
	return null;
}
