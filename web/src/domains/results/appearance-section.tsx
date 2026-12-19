import { findArtifact, findMetric } from "@shared/schemas/result-select";
import type { Metric } from "@shared/schemas/stage-result.schema";
import { MetricCard } from "../../components/analysis";
import { artifactUrl } from "../../data";
import { DARK_CIRCLE_TYPE_LABELS, labelOf, METRIC_LABELS } from "./labels";
import { ArtifactImage, Disclosure, SectionFrame } from "./section-frame";
import type { SectionProps } from "./types";
import {
	detailHex,
	detailNumber,
	detailString,
	formatFixed,
	metricCard,
} from "./view-model";

/** 色見本の四角と、16 進の値（色だけで伝えない）。 */
function Swatch({ metric }: { metric: Metric | null }) {
	const hex = metric && metric.value !== null ? detailHex(metric.detail) : null;
	if (hex === null) return null;
	return (
		<p className="m-0 flex items-center gap-2 text-sm text-muted-strong">
			<span
				aria-hidden="true"
				data-testid="swatch"
				className="inline-block size-6 rounded-sm border border-border-strong"
				style={{ backgroundColor: hex }}
			/>
			<span>色見本 {hex}</span>
		</p>
	);
}

export function AppearanceSection({ jobId, results, scopes }: SectionProps) {
	const eye = findMetric(results, "appearance.eye_color");
	const hair = findMetric(results, "appearance.hair_color");
	const skin = findMetric(results, "appearance.skin_tone");
	const circle = findMetric(results, "appearance.dark_circle");
	const redness = findMetric(results, "appearance.complexion_redness");
	const ita = skin ? detailNumber(skin.detail, "itaDeg") : null;
	const circleType = circle ? detailString(circle.detail, "type") : null;
	const overlay = findArtifact(results, "appearance.roi_overlay");
	const swatches = findArtifact(results, "appearance.swatches");
	return (
		<SectionFrame
			title="外見"
			stage="appearance"
			results={results}
			scopes={scopes}
		>
			{() => (
				<>
					<p className="m-0 text-sm text-muted-strong">
						照明の影響を受けます。同じ環境で撮った動画どうしの比較にお使いください。
					</p>
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<div className="flex flex-col gap-1">
							<MetricCard
								{...metricCard("appearance.eye_color", eye, {
									label: METRIC_LABELS.eyeColor,
								})}
							/>
							<Swatch metric={eye} />
						</div>
						<div className="flex flex-col gap-1">
							<MetricCard
								{...metricCard("appearance.hair_color", hair, {
									label: METRIC_LABELS.hairColor,
								})}
							/>
							<Swatch metric={hair} />
						</div>
						<div className="flex flex-col gap-1">
							<MetricCard
								{...metricCard("appearance.skin_tone", skin, {
									label: METRIC_LABELS.skinTone,
								})}
							/>
							<Swatch metric={skin} />
							{ita === null ? null : (
								<p className="m-0 text-sm text-muted-strong">
									ITA° {formatFixed(ita, 1)}
								</p>
							)}
						</div>
						<div className="flex flex-col gap-1">
							<MetricCard
								{...metricCard("appearance.dark_circle", circle, {
									label: METRIC_LABELS.darkCircle,
								})}
							/>
							{circleType === null || circle?.value === null ? null : (
								<p className="m-0 text-sm text-muted-strong">
									種類の目安: {labelOf(DARK_CIRCLE_TYPE_LABELS, circleType)}
								</p>
							)}
						</div>
						<MetricCard
							{...metricCard("appearance.complexion_redness", redness, {
								label: METRIC_LABELS.redness,
							})}
						/>
					</div>
					{overlay || swatches ? (
						<Disclosure summary="確認用の画像を表示する">
							<div className="flex flex-wrap gap-3">
								{overlay ? (
									<ArtifactImage
										src={artifactUrl(
											jobId,
											overlay.stage,
											overlay.artifact.path,
										)}
										alt="外見の計測に使った顔の領域を重ねた確認用の画像"
									/>
								) : null}
								{swatches ? (
									<ArtifactImage
										src={artifactUrl(
											jobId,
											swatches.stage,
											swatches.artifact.path,
										)}
										alt="抽出した色の見本の画像"
									/>
								) : null}
							</div>
						</Disclosure>
					) : null}
				</>
			)}
		</SectionFrame>
	);
}
