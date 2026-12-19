import {
	findArtifact,
	findMetric,
	segmentsOf,
} from "@shared/schemas/result-select";
import { MetricCard, SegmentTimeline } from "../../components/analysis";
import { auLabel, labelOf, METRIC_LABELS } from "./labels";
import { Disclosure, SectionFrame } from "./section-frame";
import { TimeseriesChart } from "./timeseries-chart";
import type { SectionProps } from "./types";
import {
	DEFAULT_AU_NAMES,
	dominantShare,
	expressionSegments,
	formatPercent,
	metricCard,
	timelineDuration,
} from "./view-model";

const VALENCE_AROUSAL_NAMES: Record<string, string> = {
	valence: "快・不快",
	arousal: "覚醒度",
};

export function ExpressionSection({
	jobId,
	results,
	scopes,
	clock,
}: SectionProps) {
	const dominant = findMetric(results, "expression.dominant");
	const share = dominantShare(dominant);
	const usable = dominant?.quality.usableRatio;
	const segments = expressionSegments(
		segmentsOf(results, "expression.episode"),
	);
	const valenceArousal = findArtifact(results, "expression.valence_arousal");
	const au = findArtifact(results, "expression.au");
	return (
		<SectionFrame
			title="表情"
			stage="expression"
			results={results}
			scopes={scopes}
		>
			{() => (
				<>
					<p className="m-0 text-sm text-muted-strong">
						表情の分類であり、内面の感情を示すものではありません。
					</p>
					{usable != null && (
						<p className="m-0 text-sm text-muted-strong">
							解析可能率 {formatPercent(usable)}%（動画全体に対する割合）
						</p>
					)}
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<MetricCard
							{...metricCard("expression.dominant", dominant, {
								label: METRIC_LABELS.dominantExpression,
								caption:
									share === null
										? undefined
										: `時間の割合 ${formatPercent(share)}%（参考値）`,
							})}
						/>
						<MetricCard
							{...metricCard(
								"expression.valence",
								findMetric(results, "expression.valence"),
								{
									label: METRIC_LABELS.valence,
								},
							)}
						/>
						<MetricCard
							{...metricCard(
								"expression.arousal",
								findMetric(results, "expression.arousal"),
								{
									label: METRIC_LABELS.arousal,
								},
							)}
						/>
					</div>
					{segments.length > 0 ? (
						<SegmentTimeline
							duration={timelineDuration(
								clock.duration,
								segments.map((segment) => segment.t1),
							)}
							tracks={[{ id: "expression", label: "表情", segments }]}
							currentTime={clock.time}
							onSeek={clock.seek}
						/>
					) : (
						<p className="m-0 text-sm text-muted-strong">
							表情の区間として分類されたものはありません。
						</p>
					)}
					{valenceArousal ? (
						<TimeseriesChart
							jobId={jobId}
							stage={valenceArousal.stage}
							path={valenceArousal.artifact.path}
							clock={clock}
							ariaLabel="快・不快と覚醒度の推移"
							yDomain={[-1, 1]}
							nameOf={(name) => labelOf(VALENCE_AROUSAL_NAMES, name)}
						/>
					) : null}
					{au ? (
						<Disclosure summary="主な AU（顔の筋肉の動き）の推移を表示する">
							<TimeseriesChart
								jobId={jobId}
								stage={au.stage}
								path={au.artifact.path}
								clock={clock}
								ariaLabel="顔の筋肉の動き（AU）の推移"
								nameOf={auLabel}
								selectable={{ defaults: DEFAULT_AU_NAMES }}
							/>
						</Disclosure>
					) : null}
				</>
			)}
		</SectionFrame>
	);
}
