// 指標から表示用の値を取り出す小さな関数。

import type { Metric } from "@shared/schemas/stage-result.schema";

export function numberValue(metric: Metric | null): number | null {
	return typeof metric?.value === "number" && Number.isFinite(metric.value)
		? metric.value
		: null;
}

export function stringValue(metric: Metric | null): string | null {
	return typeof metric?.value === "string" ? metric.value : null;
}

/** 0〜1 の値を、% の整数の文字列にする。 */
export function percentValue(metric: Metric | null): string | null {
	const value = numberValue(metric);
	return value === null ? null : String(Math.round(value * 100));
}

export function notesOf(metric: Metric | null): string[] {
	return metric?.quality.notes ?? [];
}

export function confidenceOf(metric: Metric | null): number | null {
	return metric?.confidence ?? null;
}
