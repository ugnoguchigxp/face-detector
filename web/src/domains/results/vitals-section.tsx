import { findArtifact, findMetric } from "@shared/schemas/result-select";
import { MetricCard } from "../../components/analysis";
import { artifactUrl } from "../../data";
import { METRIC_LABELS } from "./labels";
import { ArtifactImage, Disclosure, SectionFrame } from "./section-frame";
import { TimeseriesChart } from "./timeseries-chart";
import type { SectionProps } from "./types";
import { metricCard } from "./view-model";

export function VitalsSection({ jobId, results, scopes, clock }: SectionProps) {
	const heartRate = findArtifact(results, "vitals.heart_rate");
	const pulse = findArtifact(results, "vitals.pulse_wave");
	const resp = findArtifact(results, "vitals.resp_wave");
	const overlay = findArtifact(results, "vitals.roi_overlay");
	return (
		<SectionFrame
			title="健康指標"
			stage="vitals"
			results={results}
			scopes={scopes}
		>
			{() => (
				<>
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<MetricCard
							{...metricCard(
								"vitals.heart_rate",
								findMetric(results, "vitals.heart_rate"),
								{
									label: `${METRIC_LABELS.heartRate}（回/分）`,
								},
							)}
						/>
						<MetricCard
							{...metricCard(
								"vitals.resp_rate",
								findMetric(results, "vitals.resp_rate"),
								{
									label: `${METRIC_LABELS.respRate}（回/分）`,
								},
							)}
						/>
						<MetricCard
							{...metricCard(
								"vitals.blink_rate",
								findMetric(results, "vitals.blink_rate"),
								{
									label: `${METRIC_LABELS.blinkRate}（回/分）`,
								},
							)}
						/>
						<MetricCard
							{...metricCard(
								"vitals.perclos",
								findMetric(results, "vitals.perclos"),
								{
									label: METRIC_LABELS.perclos,
								},
							)}
						/>
						<MetricCard
							{...metricCard(
								"vitals.hrv_rmssd",
								findMetric(results, "vitals.hrv_rmssd"),
								{
									label: `${METRIC_LABELS.hrv}（実験的）`,
								},
							)}
						/>
					</div>
					{heartRate ? (
						<TimeseriesChart
							jobId={jobId}
							stage={heartRate.stage}
							path={heartRate.artifact.path}
							clock={clock}
							ariaLabel="窓ごとの心拍の推移"
							unit="回/分"
							names={["bpm"]}
							nameOf={() => "心拍"}
						/>
					) : null}
					{pulse ? (
						<Disclosure summary="脈波を表示する">
							<TimeseriesChart
								jobId={jobId}
								stage={pulse.stage}
								path={pulse.artifact.path}
								clock={clock}
								ariaLabel="脈波"
								nameOf={() => "脈波"}
							/>
						</Disclosure>
					) : null}
					{resp ? (
						<Disclosure summary="呼吸波形を表示する">
							<TimeseriesChart
								jobId={jobId}
								stage={resp.stage}
								path={resp.artifact.path}
								clock={clock}
								ariaLabel="呼吸波形"
								nameOf={() => "呼吸"}
							/>
						</Disclosure>
					) : null}
					{overlay ? (
						<Disclosure summary="確認用の画像（使った領域）を表示する">
							<ArtifactImage
								src={artifactUrl(jobId, overlay.stage, overlay.artifact.path)}
								alt="健康指標の計測に使った顔の領域を重ねた確認用の画像"
							/>
						</Disclosure>
					) : null}
				</>
			)}
		</SectionFrame>
	);
}
