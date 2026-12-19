import {
	type FacePartsSpec,
	KEYPOINT_NAMES,
	type KeypointName,
	type Measure,
} from "@shared/schemas/faceparts.schema";
import { findArtifact } from "@shared/schemas/result-select";
import type {
	Artifact,
	StageResult,
} from "@shared/schemas/stage-result.schema";
import {
	COLOR_LABELS,
	GROUP_TITLES,
	type GroupId,
	KEYPOINT_LABELS,
	MEASURE_LABELS,
	SIDE_LABELS,
	UNIT_LABELS,
} from "./labels";

// 計測結果 → 表の行、図の座標（純粋な関数）。値の再計算や独自の判定はしない。

/** この値より信頼度が低い行に印を付ける。 */
export const LOW_CONFIDENCE_THRESHOLD = 0.5;

const DASH = "—";

// ---- 書式 ----

function fixed(value: number, digits: number): string {
	// -0.0 のような表示を避ける。
	return value.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, "$1");
}

/** mm は小数 1 桁、deg は小数 1 桁に「°」、ratio は小数 2 桁。null は「—」。 */
export function formatValue(
	value: number | null,
	unit: Measure["unit"],
): string {
	if (value === null) return DASH;
	if (unit === "mm") return fixed(value, 1);
	if (unit === "deg") return `${fixed(value, 1)}°`;
	return fixed(value, 2);
}

/** 0〜1 の比を % にする（小数 1 桁）。 */
export function formatPercent(ratio: number): string {
	return `${fixed(ratio * 100, 1)}%`;
}

/** 数値 + 単位（図・カード用）。 */
export function formatWithUnit(measure: Measure): string {
	const text = formatValue(measure.value, measure.unit);
	return measure.value !== null && measure.unit === "mm" ? `${text} mm` : text;
}

/** 値のカード用。null は null のまま返す（カード側で「—」と理由を出す）。 */
export function measureText(measure: Measure): string | null {
	return measure.value === null
		? null
		: formatValue(measure.value, measure.unit);
}

// ---- パーツごとの表 ----

export type MeasureRow = {
	key: string;
	label: string;
	/** 左右のある項目だけ。 */
	side: "left" | "right" | null;
	sideLabel: string | null;
	value: string;
	unit: string;
	confidence: number;
	sd: string;
	lowConfidence: boolean;
};

export type MeasureGroup = {
	id: GroupId;
	title: string;
	rows: MeasureRow[];
};

function row(
	key: string,
	labelKey: string,
	measure: Measure,
	options: { side?: "left" | "right"; percent?: boolean } = {},
): MeasureRow {
	const side = options.side ?? null;
	const text = options.percent
		? (value: number | null) => (value === null ? DASH : formatPercent(value))
		: (value: number | null) => formatValue(value, measure.unit);
	return {
		key,
		label: MEASURE_LABELS[labelKey] ?? labelKey,
		side,
		sideLabel: side ? SIDE_LABELS[side] : null,
		value: text(measure.value),
		unit: options.percent ? "%" : UNIT_LABELS[measure.unit],
		confidence: measure.confidence,
		sd: measure.sd === null ? DASH : `±${text(measure.sd)}`,
		lowConfidence: measure.confidence < LOW_CONFIDENCE_THRESHOLD,
	};
}

function plainRows<K extends string>(
	group: string,
	items: Record<K, Measure>,
	order: readonly K[],
	percent = false,
): MeasureRow[] {
	return order.map((item) =>
		row(`${group}.${item}`, `${group}.${item}`, items[item], { percent }),
	);
}

type Sided<T> = { left: T; right: T };

function pairedRows<K extends string>(
	group: string,
	sided: Sided<Record<K, Measure>>,
	order: readonly K[],
): MeasureRow[] {
	return order.flatMap((item) =>
		(["left", "right"] as const).map((side) =>
			row(`${group}.${side}.${item}`, `${group}.*.${item}`, sided[side][item], {
				side,
			}),
		),
	);
}

/** `spec.json` の全項目を、グループごとの表の行にする。 */
export function buildMeasureGroups(spec: FacePartsSpec): MeasureGroup[] {
	const { face, eyes, brows, nose, mouth, jaw, asymmetry } = spec;
	const groups: [GroupId, MeasureRow[]][] = [
		[
			"face",
			[
				...plainRows("face", face, [
					"height",
					"width",
					"jawWidth",
					"chinWidth",
					"widthToHeight",
				]),
				...plainRows(
					"face.thirds",
					face.thirds,
					["upper", "middle", "lower"],
					true,
				),
			],
		],
		[
			"eyes",
			[
				...plainRows("eyes", eyes, [
					"interpupillary",
					"innerDistance",
					"outerDistance",
				]),
				...pairedRows("eyes", eyes, [
					"width",
					"openHeight",
					"tiltDeg",
					"irisVisibleRatio",
				]),
			],
		],
		[
			"brows",
			pairedRows("brows", brows, [
				"length",
				"archHeight",
				"tiltDeg",
				"toEyeDistance",
			]),
		],
		[
			"nose",
			plainRows("nose", nose, [
				"length",
				"width",
				"bridgeWidth",
				"tipProjection",
			]),
		],
		[
			"mouth",
			plainRows("mouth", mouth, [
				"width",
				"upperLipHeight",
				"lowerLipHeight",
				"philtrum",
				"cornerTiltDeg",
			]),
		],
		[
			"jaw",
			plainRows("jaw", jaw, ["angleDeg", "chinHeight", "chinProjection"]),
		],
		[
			"asymmetry",
			plainRows("asymmetry", asymmetry, [
				"eyeHeightDiff",
				"browHeightDiff",
				"mouthCornerDiff",
				"noseDeviation",
			]),
		],
	];
	return groups.map(([id, rows]) => ({ id, title: GROUP_TITLES[id], rows }));
}

// ---- 全体 ----

export type ThirdsPart = {
	key: "upper" | "middle" | "lower";
	label: string;
	percent: string;
	/** 帯の幅の割合（値に比例）。 */
	flex: number;
};

/** 額・鼻・口元の縦の比。1 つでも値がなければ null。 */
export function buildThirds(spec: FacePartsSpec): ThirdsPart[] | null {
	const { upper, middle, lower } = spec.face.thirds;
	if (upper.value === null || middle.value === null || lower.value === null) {
		return null;
	}
	const parts = [
		["upper", "額", upper.value],
		["middle", "鼻", middle.value],
		["lower", "口元", lower.value],
	] as const;
	return parts.map(([key, label, ratio]) => ({
		key,
		label,
		percent: formatPercent(ratio),
		flex: ratio,
	}));
}

export function formatRange(range: readonly [number, number]): string {
	return `${fixed(range[0], 1)}° 〜 ${fixed(range[1], 1)}°`;
}

// ---- 色 ----

export type ColorRow = {
	key: keyof FacePartsSpec["colors"];
	label: string;
	/** 色見本に使える "#RRGGBB"。値がない・形式が違うときは null。 */
	swatch: string | null;
	text: string | null;
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function buildColorRows(colors: FacePartsSpec["colors"]): ColorRow[] {
	return (Object.keys(COLOR_LABELS) as (keyof typeof COLOR_LABELS)[]).map(
		(key) => {
			const text = colors[key];
			return {
				key,
				label: COLOR_LABELS[key],
				swatch: text !== null && HEX_COLOR.test(text) ? text : null,
				text,
			};
		},
	);
}

// ---- 特徴点 ----

export type KeypointRow = {
	name: KeypointName;
	label: string;
	x: string;
	y: string;
	z: string;
};

export function buildKeypointRows(spec: FacePartsSpec): KeypointRow[] {
	return KEYPOINT_NAMES.map((name) => {
		const [x, y, z] = spec.keypoints[name];
		return {
			name,
			label: KEYPOINT_LABELS[name],
			x: fixed(x, 1),
			y: fixed(y, 1),
			z: fixed(z, 1),
		};
	});
}

/** 特徴点を CSV（名前,x,y,z。mm、小数 1 桁）にする。 */
export function buildKeypointCsv(spec: FacePartsSpec): string {
	const lines = buildKeypointRows(spec).map(
		(item) => `${item.name},${item.x},${item.y},${item.z}`,
	);
	return ["name,x,y,z", ...lines].join("\n");
}

// ---- 図（正面から見た図） ----

export type DiagramPoint = { x: number; y: number };

/**
 * 計測の座標（+x は対象者の左、+y は上）を図の座標にする。
 * +x はそのまま右へ（図の右側が対象者の左）、SVG は下が正なので y だけ反転する。
 * 反転はここだけで行う。
 */
export function toDiagramPoint(
	point: readonly [number, number, number],
): DiagramPoint {
	return { x: point[0], y: -point[1] };
}

export type DiagramMark = DiagramPoint & {
	name: KeypointName;
	label: string;
	side: "left" | "right" | "center";
	/** 計測の座標（x, y, z。mm、小数 1 桁）。 */
	coords: string;
};

export type DiagramDimension = {
	id: string;
	label: string;
	valueText: string;
	from: DiagramPoint;
	to: DiagramPoint;
	labelAt: DiagramPoint;
	anchor: "middle" | "start";
	/** 縦の線の文字を -90 度回す。 */
	rotate: boolean;
};

export type Diagram = {
	viewBox: string;
	centerX: number;
	marks: DiagramMark[];
	/** 顔の輪郭（SVG path の d）。 */
	outline: string;
	dimensions: DiagramDimension[];
	sideLabels: {
		id: "subject-right" | "subject-left";
		text: string;
		at: DiagramPoint;
		anchor: "start" | "end";
	}[];
};

const OUTLINE: readonly KeypointName[] = [
	"forehead_top",
	"cheek_l",
	"jaw_angle_l",
	"chin_tip",
	"jaw_angle_r",
	"cheek_r",
];

const DIAGRAM_PADDING = 22;
const HEIGHT_LINE_GAP = 12;

function sideOf(name: KeypointName): DiagramMark["side"] {
	if (name.endsWith("_l")) return "left";
	if (name.endsWith("_r")) return "right";
	return "center";
}

function round1(value: number): number {
	return Math.round(value * 10) / 10;
}

export function buildDiagram(spec: FacePartsSpec): Diagram {
	const at = (name: KeypointName) => toDiagramPoint(spec.keypoints[name]);
	const marks: DiagramMark[] = KEYPOINT_NAMES.map((name) => {
		const [x, y, z] = spec.keypoints[name];
		return {
			...at(name),
			name,
			label: KEYPOINT_LABELS[name],
			side: sideOf(name),
			coords: `x ${fixed(x, 1)}, y ${fixed(y, 1)}, z ${fixed(z, 1)} mm`,
		};
	});

	const halfFace = Math.max(...marks.map((mark) => Math.abs(mark.x)));
	const heightLineX = halfFace + HEIGHT_LINE_GAP;
	const midpoint = (a: DiagramPoint, b: DiagramPoint): DiagramPoint => ({
		x: (a.x + b.x) / 2,
		y: (a.y + b.y) / 2,
	});
	const dimension = (
		id: string,
		label: string,
		measure: Measure,
		from: DiagramPoint,
		to: DiagramPoint,
		layout: {
			labelOffset: DiagramPoint;
			anchor?: "middle" | "start";
			rotate?: boolean;
		},
	): DiagramDimension => {
		const mid = midpoint(from, to);
		return {
			id,
			label,
			valueText: formatWithUnit(measure),
			from,
			to,
			labelAt: {
				x: mid.x + layout.labelOffset.x,
				y: mid.y + layout.labelOffset.y,
			},
			anchor: layout.anchor ?? "middle",
			rotate: layout.rotate ?? false,
		};
	};
	const forehead = at("forehead_top");
	const chin = at("chin_tip");
	const dimensions: DiagramDimension[] = [
		dimension(
			"face-width",
			"顔の幅",
			spec.face.width,
			at("cheek_l"),
			at("cheek_r"),
			{
				labelOffset: { x: 0, y: -4 },
			},
		),
		dimension(
			"face-height",
			"顔の高さ",
			spec.face.height,
			{ x: heightLineX, y: forehead.y },
			{ x: heightLineX, y: chin.y },
			{ labelOffset: { x: -4, y: 0 }, rotate: true },
		),
		dimension(
			"interpupillary",
			"瞳孔間",
			spec.eyes.interpupillary,
			at("pupil_r"),
			at("pupil_l"),
			{
				labelOffset: { x: 0, y: -4 },
			},
		),
		dimension(
			"nose-length",
			"鼻の長さ",
			spec.nose.length,
			at("nasion"),
			at("subnasale"),
			{
				labelOffset: { x: 3, y: 0 },
				anchor: "start",
			},
		),
		dimension(
			"nose-width",
			"鼻の幅",
			spec.nose.width,
			at("alar_r"),
			at("alar_l"),
			{
				labelOffset: { x: 0, y: 9 },
			},
		),
		dimension(
			"mouth-width",
			"口の幅",
			spec.mouth.width,
			at("mouth_corner_r"),
			at("mouth_corner_l"),
			{
				labelOffset: { x: 0, y: 9 },
			},
		),
	];

	const ys = [
		...marks.map((mark) => mark.y),
		...dimensions.flatMap((item) => [item.from.y, item.to.y, item.labelAt.y]),
	];
	const minY = Math.min(...ys) - DIAGRAM_PADDING;
	const maxY = Math.max(...ys) + DIAGRAM_PADDING;
	const halfWidth = heightLineX + DIAGRAM_PADDING;
	const outline = `${OUTLINE.map((name, index) => {
		const point = at(name);
		return `${index === 0 ? "M" : "L"}${round1(point.x)} ${round1(point.y)}`;
	}).join(" ")} Z`;

	return {
		viewBox: `${round1(-halfWidth)} ${round1(minY)} ${round1(halfWidth * 2)} ${round1(maxY - minY)}`,
		centerX: 0,
		marks,
		outline,
		dimensions,
		sideLabels: [
			{
				id: "subject-right",
				text: "本人の右",
				at: { x: -halfWidth + 3, y: minY + 8 },
				anchor: "start",
			},
			{
				id: "subject-left",
				text: "本人の左",
				at: { x: halfWidth - 3, y: minY + 8 },
				anchor: "end",
			},
		],
	};
}

// ---- 成果物 ----

export type FacePartsArtifacts = {
	spec: Artifact | null;
	brief: Artifact | null;
	overlay: Artifact | null;
	front: Artifact | null;
	side: Artifact | null;
};

export function pickArtifacts(
	results: readonly StageResult[],
): FacePartsArtifacts {
	const get = (name: Parameters<typeof findArtifact>[1]) =>
		findArtifact(results, name)?.artifact ?? null;
	return {
		spec: get("faceparts.spec"),
		brief: get("faceparts.brief"),
		overlay: get("faceparts.overlay"),
		front: get("faceparts.reference_front"),
		side: get("faceparts.reference_side"),
	};
}

/** 保存するときのファイル名（パスの最後の要素）。 */
export function fileNameOf(path: string): string {
	return path.split("/").pop() ?? path;
}
