// 結果 → 表示用の値（純粋な関数）。判断や取得は持たない。

import type { Quality } from "@shared/schemas/prepare.schema";
import type {
	Metric,
	MetricKey,
	Segment,
	Timeseries,
} from "@shared/schemas/stage-result.schema";
import type { MetricCardProps, SegmentTone } from "../../components/analysis";
import { formatTime } from "../../components/analysis/format";
import {
	COLOR_LABELS,
	ETHNICITY_LABELS,
	EXPRESSION_LABELS,
	labelOf,
	QUALITY_REASON_LABELS,
} from "./labels";

export const PAGE_NOTICE =
	"この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。";
export const OUT_OF_SCOPE_TEXT = "この項目は解析の対象に含まれていません。";
export const MISSING_METRIC_NOTE = "この指標は結果に含まれていません。";
export const DEFAULT_CAPTION = "参考値";
export const EXPERIMENTAL_CAPTION = "実験的な指標（参考値）";
export const ETHNICITY_CAVEAT_FALLBACK =
	"見た目だけからの統計的な推定です。本人の出自や自認を示すものではなく、精度には偏りがあります。";
export const NO_CLEAR_ESTIMATE_TEXT = "はっきりした推定は得られませんでした";

// ---- 数値の書式 ----

/** 小数の桁数を固定して文字にする。`-0.00` にはしない。 */
export function formatFixed(value: number, digits: number): string {
	const text = value.toFixed(digits);
	return Number(text) === 0 ? (0).toFixed(digits) : text;
}

/** 比率（0〜1）を % の数値の文字にする。 */
export function formatPercent(ratio: number, digits = 0): string {
	return formatFixed(ratio * 100, digits);
}

type MetricFormat = {
	unit?: string;
	render(value: number): string;
};

const integer = (value: number) => formatFixed(value, 0);
const oneDecimal = (value: number) => formatFixed(value, 1);
const twoDecimals = (value: number) => formatFixed(value, 2);

/** 指標ごとの書式（丸めと単位）。表に無い数値の指標は小数 2 桁。 */
export const METRIC_FORMATS: Partial<Record<MetricKey, MetricFormat>> = {
	"vitals.heart_rate": { unit: "回/分", render: integer },
	"vitals.resp_rate": { unit: "回/分", render: integer },
	"vitals.blink_rate": { unit: "回/分", render: oneDecimal },
	"vitals.perclos": {
		unit: "%",
		render: (value) => formatPercent(value, 1),
	},
	"vitals.hrv_rmssd": { unit: "ms", render: integer },
	"appearance.skin_tone": { render: integer },
	"appearance.dark_circle": { unit: "ΔL*", render: oneDecimal },
	"appearance.complexion_redness": { unit: "a*", render: oneDecimal },
	"expression.valence": { render: twoDecimals },
	"expression.arousal": { render: twoDecimals },
};

const CATEGORY_TABLES: Partial<Record<MetricKey, Record<string, string>>> = {
	"appearance.eye_color": COLOR_LABELS,
	"appearance.hair_color": COLOR_LABELS,
	"expression.dominant": EXPRESSION_LABELS,
	"ethnicity.estimate": ETHNICITY_LABELS,
};

/** 指標の値を表示用の文字にする。`null`（測れなかった）は `null` のまま。0 にしない。 */
export function formatMetricValue(
	key: MetricKey,
	value: Metric["value"],
): string | null {
	if (value === null) return null;
	if (typeof value === "string") {
		return labelOf(CATEGORY_TABLES[key] ?? {}, value);
	}
	if (!Number.isFinite(value)) return null;
	return (METRIC_FORMATS[key]?.render ?? twoDecimals)(value);
}

// ---- detail の取り出し ----

type Detail = Metric["detail"];

export function detailNumber(detail: Detail, key: string): number | null {
	const value = detail[key];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function detailString(detail: Detail, key: string): string | null {
	const value = detail[key];
	return typeof value === "string" && value !== "" ? value : null;
}

/** 数値だけの連想配列（確率、割合）。形が違えば `null`。 */
export function detailNumbers(
	detail: Detail,
	key: string,
): Record<string, number> | null {
	const value = detail[key];
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return null;
	}
	const entries = Object.entries(value).filter(
		(entry): entry is [string, number] =>
			typeof entry[1] === "number" && Number.isFinite(entry[1]),
	);
	return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** 色見本に使える 16 進（#RRGGBB）。それ以外は `null`（CSS に渡さない）。 */
export function detailHex(detail: Detail): string | null {
	const hex = detailString(detail, "hex");
	return hex !== null && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : null;
}

// ---- 指標カード ----

type CardExtras = { label: string; caption?: string };

/** 指標 1 つを `MetricCard` の props にする。結果に無い指標は「値なし」と理由を出す。 */
export function metricCard(
	key: MetricKey,
	metric: Metric | null,
	{ label, caption }: CardExtras,
): MetricCardProps {
	if (metric === null) {
		return {
			label,
			value: null,
			confidence: key.startsWith("expression.") ? undefined : null,
			notes: [MISSING_METRIC_NOTE],
			caption: caption ?? DEFAULT_CAPTION,
		};
	}
	const value = formatMetricValue(key, metric.value);
	const experimental = metric.detail.experimental === true;
	return {
		label,
		value,
		unit: value === null ? undefined : METRIC_FORMATS[key]?.unit,
		// 旧結果の表情指標も、時間割合や解析可能率を信頼度として表示しない。
		confidence: key.startsWith("expression.") ? undefined : metric.confidence,
		notes: metric.quality.notes,
		caption: caption ?? (experimental ? EXPERIMENTAL_CAPTION : DEFAULT_CAPTION),
	};
}

/** 最も多い表情の時間の割合（`detail.distribution`）。無ければ `null`。 */
export function dominantShare(metric: Metric | null): number | null {
	if (metric === null || typeof metric.value !== "string") return null;
	return detailNumbers(metric.detail, "distribution")?.[metric.value] ?? null;
}

// ---- 区間の帯 ----

export type TimelineSegment = {
	t0: number;
	t1: number;
	label: string;
	tone?: SegmentTone;
};

const NEGATIVE_EXPRESSIONS = new Set([
	"sad",
	"fear",
	"disgust",
	"anger",
	"contempt",
]);

export function expressionTone(label: string): SegmentTone {
	if (label === "happy") return "positive";
	if (label === "surprise") return "warning";
	return NEGATIVE_EXPRESSIONS.has(label) ? "negative" : "neutral";
}

export function expressionSegments(segments: Segment[]): TimelineSegment[] {
	return segments.map((segment) => ({
		t0: segment.t0,
		t1: segment.t1,
		label: labelOf(EXPRESSION_LABELS, segment.label),
		tone: expressionTone(segment.label),
	}));
}

export function unusableSegments(segments: Segment[]): TimelineSegment[] {
	return segments.map((segment) => ({
		t0: segment.t0,
		t1: segment.t1,
		label: labelOf(QUALITY_REASON_LABELS, segment.label),
		tone: "warning",
	}));
}

/** 帯の横軸の長さ。動画の長さが分かればそれ、まだなら区間の終わり。 */
export function timelineDuration(
	clockDuration: number,
	ends: readonly number[],
): number {
	if (Number.isFinite(clockDuration) && clockDuration > 0) return clockDuration;
	return Math.max(1, ...ends.filter(Number.isFinite));
}

/** 使えた割合（0〜1）。秒数の重みで数える。区間が無ければ `null`。 */
export function usableRatio(quality: Quality): number | null {
	let total = 0;
	let usable = 0;
	for (const segment of quality.segments) {
		const length = segment.t1 - segment.t0;
		if (!(length > 0)) continue;
		total += length;
		if (segment.usable) usable += length;
	}
	return total > 0 ? usable / total : null;
}

// ---- 時系列 ----

export const DEFAULT_AU_NAMES = ["AU04", "AU06", "AU12", "AU26"] as const;

/** 初期表示の系列。既定が 1 つも無ければ、先頭から最大 4 つ。 */
export function initialSeriesNames(
	available: readonly string[],
	defaults: readonly string[],
): string[] {
	const wanted = defaults.filter((name) => available.includes(name));
	return wanted.length > 0 ? wanted : available.slice(0, 4);
}

export function chartSeries(
	data: Timeseries,
	names: readonly string[],
	nameOf: (name: string) => string,
) {
	return names.flatMap((name) => {
		const y = Object.hasOwn(data.series, name) ? data.series[name] : undefined;
		return y ? [{ name: nameOf(name), t: data.t, y }] : [];
	});
}

// ---- 所見の根拠、確率 ----

/** 根拠の時刻の表示（`0:12.0〜0:18.5`）。時刻が無ければ `null`。 */
export function evidenceTimeText(
	t0: number | null,
	t1: number | null,
): string | null {
	if (t0 === null) return null;
	return t1 === null || t1 === t0
		? formatTime(t0)
		: `${formatTime(t0)}〜${formatTime(t1)}`;
}

export type ProbabilityRow = { id: string; label: string; percent: number };

/** 区分ごとの確率を、大きい順の横棒用の行にする（棒の長さは 0〜100 に収める）。 */
export function probabilityRows(
	probabilities: Record<string, number>,
): ProbabilityRow[] {
	return Object.entries(probabilities)
		.map(([id, value]) => ({
			id,
			label: labelOf(ETHNICITY_LABELS, id),
			percent: Math.min(100, Math.max(0, value * 100)),
		}))
		.sort((a, b) => b.percent - a.percent);
}
