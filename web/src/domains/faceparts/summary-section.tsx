import type { FacePartsSpec } from "@shared/schemas/faceparts.schema";
import { MetricCard } from "../../components/analysis";
import { FACE_SHAPE_LABELS } from "./labels";
import { PanelSection } from "./panel-section";
import { buildThirds, formatRange, measureText } from "./view-model";

/** 全体（顔の形、高さ・幅、縦の比、縮尺、使ったフレーム数）。 */
export function SummarySection({
	spec,
	shapeConfidence = null,
}: {
	spec: FacePartsSpec;
	shapeConfidence?: number | null;
}) {
	const { face, scale, frames } = spec;
	const thirds = buildThirds(spec);
	return (
		<PanelSection label="全体">
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
				<MetricCard
					label="顔の形"
					value={FACE_SHAPE_LABELS[face.shape]}
					confidence={shapeConfidence}
					caption="参考値（比率からの目安です）"
				/>
				<MetricCard
					label="顔の高さ"
					value={measureText(face.height)}
					unit="mm"
					confidence={face.height.confidence}
					caption="参考値"
				/>
				<MetricCard
					label="顔の幅"
					value={measureText(face.width)}
					unit="mm"
					confidence={face.width.confidence}
					caption="参考値"
				/>
				<MetricCard
					label="幅 ÷ 高さ"
					value={measureText(face.widthToHeight)}
					confidence={face.widthToHeight.confidence}
					caption="参考値"
				/>
				<MetricCard
					label="縮尺（1 ピクセルあたり）"
					value={scale.mmPerPixel.toFixed(3)}
					unit="mm"
					confidence={scale.confidence}
					caption="虹彩の直径（11.7mm）を基準にしています"
				/>
				<MetricCard
					label="使ったフレーム数"
					value={String(frames.used)}
					unit="枚"
					caption={`左右の向き ${formatRange(frames.yawRangeDeg)} / 上下の向き ${formatRange(frames.pitchRangeDeg)}`}
				/>
			</div>
			<div className="flex flex-col gap-2">
				<h4 className="m-0 text-sm font-medium text-muted-strong">
					縦の比（額・鼻・口元）
				</h4>
				{thirds ? (
					<>
						<div
							role="img"
							aria-label={`縦の比: ${thirds.map((part) => `${part.label} ${part.percent}`).join("、")}`}
							className="flex h-8 w-full overflow-hidden rounded-control border border-border-strong"
						>
							{thirds.map((part) => (
								<div
									key={part.key}
									data-thirds={part.key}
									style={{ flex: part.flex }}
									className="flex items-center justify-center border-r border-border-strong bg-brand-soft text-xs text-brand-strong last:border-r-0"
								>
									{part.label}
								</div>
							))}
						</div>
						<ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm">
							{thirds.map((part) => (
								<li key={part.key}>
									{part.label}: <strong>{part.percent}</strong>
								</li>
							))}
						</ul>
					</>
				) : (
					<p className="m-0 text-sm text-muted-strong">縦の比: —</p>
				)}
			</div>
			{spec.notes.length > 0 ? (
				<ul className="m-0 list-disc pl-5 text-sm text-muted-strong">
					{spec.notes.map((note) => (
						<li key={note}>{note}</li>
					))}
				</ul>
			) : null}
		</PanelSection>
	);
}
