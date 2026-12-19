import { qualitySchema } from "@shared/schemas/prepare.schema";
import { findArtifact, segmentsOf } from "@shared/schemas/result-select";
import { SegmentTimeline } from "../../components/analysis";
import { useArtifactJson } from "../../data";
import { SectionFrame } from "./section-frame";
import type { SectionProps } from "./types";
import {
	formatPercent,
	timelineDuration,
	unusableSegments,
	usableRatio,
} from "./view-model";

function UsableRatio({
	jobId,
	results,
}: Pick<SectionProps, "jobId" | "results">) {
	const found = findArtifact(results, "prepare.quality");
	const query = useArtifactJson(
		jobId,
		"prepare",
		found?.artifact.path,
		qualitySchema,
	);
	const ratio = query.data ? usableRatio(query.data) : null;
	return (
		<p className="m-0 text-sm text-ink">
			使えた割合:{" "}
			{ratio === null ? (
				<span className="text-muted-strong">
					{query.isPending && found ? "読み込み中…" : "取得できませんでした"}
				</span>
			) : (
				<strong>{formatPercent(ratio)}%</strong>
			)}
		</p>
	);
}

export function QualitySection({
	jobId,
	results,
	scopes,
	clock,
}: SectionProps) {
	const segments = unusableSegments(segmentsOf(results, "prepare.unusable"));
	return (
		<SectionFrame
			title="映像の品質"
			stage="prepare"
			results={results}
			scopes={scopes}
		>
			{() => (
				<>
					<UsableRatio jobId={jobId} results={results} />
					{segments.length > 0 ? (
						<SegmentTimeline
							duration={timelineDuration(
								clock.duration,
								segments.map((segment) => segment.t1),
							)}
							tracks={[{ id: "unusable", label: "使えない区間", segments }]}
							currentTime={clock.time}
							onSeek={clock.seek}
						/>
					) : (
						<p className="m-0 text-sm text-muted-strong">
							使えない区間はありませんでした。
						</p>
					)}
				</>
			)}
		</SectionFrame>
	);
}
