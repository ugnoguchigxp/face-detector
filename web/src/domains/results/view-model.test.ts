import type {
	Metric,
	Segment,
	Timeseries,
} from "@shared/schemas/stage-result.schema";
import { describe, expect, it } from "vitest";
import { AU_LABELS, auLabel, labelOf } from "./labels";
import {
	chartSeries,
	DEFAULT_AU_NAMES,
	detailHex,
	detailNumber,
	detailNumbers,
	detailString,
	dominantShare,
	EXPERIMENTAL_CAPTION,
	evidenceTimeText,
	expressionSegments,
	expressionTone,
	formatFixed,
	formatMetricValue,
	formatPercent,
	initialSeriesNames,
	MISSING_METRIC_NOTE,
	metricCard,
	probabilityRows,
	timelineDuration,
	unusableSegments,
	usableRatio,
} from "./view-model";

function metric(overrides: Partial<Metric>): Metric {
	return {
		key: "vitals.heart_rate",
		value: 72,
		unit: "bpm",
		confidence: 0.9,
		window: null,
		method: "test",
		quality: { usableRatio: null, notes: [] },
		detail: {},
		...overrides,
	};
}

function segment(overrides: Partial<Segment>): Segment {
	return {
		kind: "expression.episode",
		t0: 0,
		t1: 1,
		label: "happy",
		confidence: null,
		data: {},
		...overrides,
	};
}

describe("labels", () => {
	it("returns the Japanese name, and the raw id when unknown", () => {
		expect(labelOf({ a: "あ" }, "a")).toBe("あ");
		expect(labelOf({ a: "あ" }, "zzz")).toBe("zzz");
		expect(labelOf({ a: "あ" }, "constructor")).toBe("constructor");
		expect(auLabel("AU12")).toBe(`AU12 ${AU_LABELS.AU12}`);
		expect(auLabel("AU99")).toBe("AU99");
	});
});

describe("number formats", () => {
	it("fixes digits and never prints negative zero", () => {
		expect(formatFixed(71.6, 0)).toBe("72");
		expect(formatFixed(-0.001, 2)).toBe("0.00");
		expect(formatFixed(-0.5, 1)).toBe("-0.5");
		expect(formatPercent(0.03, 1)).toBe("3.0");
		expect(formatPercent(0.824)).toBe("82");
	});

	it("rounds each metric by its own table entry", () => {
		expect(formatMetricValue("vitals.heart_rate", 71.6)).toBe("72");
		expect(formatMetricValue("vitals.resp_rate", 15.2)).toBe("15");
		expect(formatMetricValue("vitals.blink_rate", 15.789)).toBe("15.8");
		expect(formatMetricValue("vitals.perclos", 0.03)).toBe("3.0");
		expect(formatMetricValue("expression.valence", -0.054)).toBe("-0.05");
		expect(formatMetricValue("appearance.skin_tone", 4)).toBe("4");
		expect(formatMetricValue("appearance.dark_circle", 3.24)).toBe("3.2");
		// 表に無い数値の指標は小数 2 桁。
		expect(formatMetricValue("speech.speech_ratio", 0.5)).toBe("0.50");
	});

	it("keeps null as null (not 0), and drops non-finite numbers", () => {
		expect(formatMetricValue("vitals.heart_rate", null)).toBeNull();
		expect(formatMetricValue("vitals.heart_rate", Number.NaN)).toBeNull();
		expect(formatMetricValue("vitals.heart_rate", 0)).toBe("0");
	});

	it("translates known categories and shows unknown ones as they are", () => {
		expect(formatMetricValue("appearance.eye_color", "brown_dark")).toBe(
			"濃い茶色",
		);
		expect(formatMetricValue("appearance.hair_color", "mystery_hue")).toBe(
			"mystery_hue",
		);
		expect(formatMetricValue("expression.dominant", "happy")).toBe("笑顔");
		expect(formatMetricValue("ethnicity.estimate", "east_asian")).toBe(
			"東アジア系",
		);
		// 分類の表が無い指標の文字はそのまま。
		expect(formatMetricValue("speech.language", "ja")).toBe("ja");
	});
});

describe("detail helpers", () => {
	it("reads typed values and rejects other shapes", () => {
		const detail = {
			n: 1.5,
			bad: Number.NaN,
			s: "text",
			empty: "",
			hex: "#5A3A22",
			probs: { a: 0.5, b: "x", c: Number.POSITIVE_INFINITY },
			list: [1],
			none: null,
		};
		expect(detailNumber(detail, "n")).toBe(1.5);
		expect(detailNumber(detail, "bad")).toBeNull();
		expect(detailNumber(detail, "s")).toBeNull();
		expect(detailString(detail, "s")).toBe("text");
		expect(detailString(detail, "empty")).toBeNull();
		expect(detailString(detail, "n")).toBeNull();
		expect(detailNumbers(detail, "probs")).toEqual({ a: 0.5 });
		expect(detailNumbers(detail, "list")).toBeNull();
		expect(detailNumbers(detail, "none")).toBeNull();
		expect(detailNumbers(detail, "s")).toBeNull();
		expect(detailNumbers({ x: { a: "z" } }, "x")).toBeNull();
		expect(detailHex(detail)).toBe("#5A3A22");
		expect(detailHex({ hex: "red; background:url(x)" })).toBeNull();
		expect(detailHex({})).toBeNull();
	});
});

describe("metricCard", () => {
	it("formats a normal metric with its unit, confidence and notes", () => {
		const card = metricCard(
			"vitals.heart_rate",
			metric({ quality: { usableRatio: 0.9, notes: ["注記"] } }),
			{ label: "心拍" },
		);
		expect(card).toMatchObject({
			label: "心拍",
			value: "72",
			unit: "回/分",
			confidence: 0.9,
			notes: ["注記"],
			caption: "参考値",
		});
	});

	it("keeps the reason for a null value and has no unit", () => {
		const card = metricCard(
			"vitals.hrv_rmssd",
			metric({
				key: "vitals.hrv_rmssd",
				value: null,
				confidence: null,
				quality: { usableRatio: null, notes: ["短すぎます"] },
				detail: { experimental: true },
			}),
			{ label: "心拍変動" },
		);
		expect(card.value).toBeNull();
		expect(card.unit).toBeUndefined();
		expect(card.notes).toEqual(["短すぎます"]);
		expect(card.caption).toBe(EXPERIMENTAL_CAPTION);
	});

	it("says the metric is missing when the result has none", () => {
		const card = metricCard("vitals.perclos", null, { label: "目" });
		expect(card.value).toBeNull();
		expect(card.notes).toEqual([MISSING_METRIC_NOTE]);
		expect(card.caption).toBe("参考値");
		expect(
			metricCard("vitals.perclos", null, { label: "目", caption: "独自" })
				.caption,
		).toBe("独自");
	});

	it("lets the caller replace the caption", () => {
		expect(
			metricCard("vitals.perclos", metric({ value: 0.1 }), {
				label: "x",
				caption: "独自",
			}).caption,
		).toBe("独自");
	});
});

describe("dominantShare", () => {
	it("reads the share of the dominant expression from the distribution", () => {
		const dominant = metric({
			key: "expression.dominant",
			value: "neutral",
			detail: { distribution: { neutral: 0.82, happy: 0.1 } },
		});
		expect(dominantShare(dominant)).toBe(0.82);
		expect(dominantShare(metric({ value: "sad", detail: {} }))).toBeNull();
		expect(dominantShare(metric({ value: 3 }))).toBeNull();
		expect(dominantShare(null)).toBeNull();
	});
});

describe("segments", () => {
	it("maps expression segments to labels and tones", () => {
		expect(expressionTone("happy")).toBe("positive");
		expect(expressionTone("surprise")).toBe("warning");
		expect(expressionTone("anger")).toBe("negative");
		expect(expressionTone("neutral")).toBe("neutral");
		expect(expressionTone("odd")).toBe("neutral");
		expect(
			expressionSegments([segment({ t0: 1, t1: 2, label: "happy" })]),
		).toEqual([{ t0: 1, t1: 2, label: "笑顔", tone: "positive" }]);
	});

	it("names unusable reasons in Japanese and keeps unknown ones", () => {
		const [a, b] = unusableSegments([
			segment({ kind: "prepare.unusable", label: "no_face" }),
			segment({ kind: "prepare.unusable", label: "new_reason" }),
		]);
		expect(a?.label).toBe("顔が見えない");
		expect(b?.label).toBe("new_reason");
		expect(a?.tone).toBe("warning");
	});

	it("picks the timeline length from the video, else the segments", () => {
		expect(timelineDuration(20, [3])).toBe(20);
		expect(timelineDuration(0, [3, 7])).toBe(7);
		expect(timelineDuration(Number.NaN, [])).toBe(1);
		expect(timelineDuration(0, [0.2])).toBe(1);
		expect(timelineDuration(0, [Number.NaN, 4])).toBe(4);
	});
});

describe("usableRatio", () => {
	const base = {
		eyeDistancePx: null,
		brightness: null,
		motion: null,
		reasons: [],
	};
	it("weights by seconds and ignores empty segments", () => {
		expect(
			usableRatio({
				version: 1,
				segments: [
					{ ...base, t0: 0, t1: 3, usable: true },
					{ ...base, t0: 3, t1: 4, usable: false },
					{ ...base, t0: 4, t1: 4, usable: false },
				],
			}),
		).toBe(0.75);
		expect(usableRatio({ version: 1, segments: [] })).toBeNull();
	});
});

describe("time series helpers", () => {
	const data: Timeseries = {
		version: 1,
		name: "x",
		unit: "u",
		t: [0, 1],
		series: { AU04: [0, 1], AU12: [1, null] },
	};

	it("selects the default series, else the first four", () => {
		expect(DEFAULT_AU_NAMES).toEqual(["AU04", "AU06", "AU12", "AU26"]);
		expect(
			initialSeriesNames(["AU04", "AU12", "AU45"], DEFAULT_AU_NAMES),
		).toEqual(["AU04", "AU12"]);
		expect(
			initialSeriesNames(["a", "b", "c", "d", "e"], DEFAULT_AU_NAMES),
		).toEqual(["a", "b", "c", "d"]);
	});

	it("builds chart series for names that exist only", () => {
		expect(chartSeries(data, ["AU12", "AU99"], (name) => `n:${name}`)).toEqual([
			{ name: "n:AU12", t: [0, 1], y: [1, null] },
		]);
		expect(chartSeries(data, ["toString"], (name) => name)).toEqual([]);
	});
});

describe("evidence and probabilities", () => {
	it("formats evidence times", () => {
		expect(evidenceTimeText(null, 3)).toBeNull();
		expect(evidenceTimeText(12, 18.5)).toBe("0:12.0〜0:18.5");
		expect(evidenceTimeText(12, null)).toBe("0:12.0");
		expect(evidenceTimeText(12, 12)).toBe("0:12.0");
	});

	it("sorts probabilities and keeps bars within 0..100", () => {
		expect(
			probabilityRows({ white: 0.2, asian: 0.7, odd_group: 1.4, neg: -0.1 }),
		).toEqual([
			{ id: "odd_group", label: "odd_group", percent: 100 },
			{ id: "asian", label: "アジア系", percent: 70 },
			{ id: "white", label: "白人系", percent: 20 },
			{ id: "neg", label: "neg", percent: 0 },
		]);
	});
});
