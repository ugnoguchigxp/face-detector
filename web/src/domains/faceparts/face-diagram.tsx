import type { FacePartsSpec } from "@shared/schemas/faceparts.schema";
import { useState } from "react";
import { PanelSection } from "./panel-section";
import { buildDiagram, type DiagramMark } from "./view-model";

const MARK_COLORS: Record<DiagramMark["side"], string> = {
	left: "#176456",
	right: "#8a4b08",
	center: "#3b4754",
};

const MARK_RADIUS = 2.2;

/** 特徴点を正面から見た図。図の右側が本人の左。点に載せる・フォーカスで名前と座標を出す。 */
export function FaceDiagram({ spec }: { spec: FacePartsSpec }) {
	const diagram = buildDiagram(spec);
	const [active, setActive] = useState<DiagramMark | null>(null);
	return (
		<PanelSection label="正面から見た図">
			<p className="m-0 text-sm text-muted-strong">
				正面から見た図です。図の右側が本人の左、図の左側が本人の右です。点にマウスを載せるか、キーボードで移動すると、名前と座標が表示されます。
			</p>
			<svg
				viewBox={diagram.viewBox}
				role="img"
				aria-label="特徴点を正面から見た図"
				className="mx-auto w-full max-w-md rounded-control border border-border bg-page"
			>
				<path
					d={diagram.outline}
					fill="none"
					stroke="#9aa7b4"
					strokeWidth={0.8}
					strokeDasharray="3 2"
				/>
				{diagram.dimensions.map((item) => (
					<g key={item.id} data-dimension={item.id}>
						<line
							x1={item.from.x}
							y1={item.from.y}
							x2={item.to.x}
							y2={item.to.y}
							stroke="#1f7a6a"
							strokeWidth={0.8}
						/>
						<text
							x={item.labelAt.x}
							y={item.labelAt.y}
							textAnchor={item.anchor}
							fontSize={5.5}
							fill="#17202a"
							stroke="#f6f7f9"
							strokeWidth={1.6}
							paintOrder="stroke"
							transform={
								item.rotate
									? `rotate(-90 ${item.labelAt.x} ${item.labelAt.y})`
									: undefined
							}
						>
							{item.label} {item.valueText}
						</text>
					</g>
				))}
				{diagram.sideLabels.map((item) => (
					<text
						key={item.id}
						data-side-label={item.id}
						x={item.at.x}
						y={item.at.y}
						textAnchor={item.anchor}
						fontSize={6}
						fontWeight={600}
						fill="#3b4754"
					>
						{item.text}
					</text>
				))}
				{diagram.marks.map((mark) => (
					// biome-ignore lint/a11y/noStaticElementInteractions: SVG の点は tabIndex でキーボードから届き、フォーカスでも情報を出す（読み上げは aria-label）。
					<circle
						key={mark.name}
						data-keypoint={mark.name}
						data-side={mark.side}
						cx={mark.x}
						cy={mark.y}
						r={MARK_RADIUS}
						fill={MARK_COLORS[mark.side]}
						stroke="#ffffff"
						strokeWidth={0.6}
						tabIndex={0}
						aria-label={`${mark.label} ${mark.coords}`}
						onMouseEnter={() => setActive(mark)}
						onMouseLeave={() => setActive(null)}
						onFocus={() => setActive(mark)}
						onBlur={() => setActive(null)}
					>
						<title>{`${mark.label}: ${mark.coords}`}</title>
					</circle>
				))}
			</svg>
			<p role="status" className="m-0 min-h-6 text-sm">
				{active ? `${active.label}（${active.name}）: ${active.coords}` : null}
			</p>
		</PanelSection>
	);
}
