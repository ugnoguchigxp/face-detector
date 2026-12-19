import type { Scope } from "@shared/schemas/consent.schema";
import type { Report } from "@shared/schemas/report.schema";
import { stageStatus } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";

const SCENE_OBSERVATIONS = {
	lighting: ["顔全体に光が当たっています。", "顔に当たる光に偏りがあります。"],
	camera: [
		"顔が正面を向いています。",
		"顔が横を向いています。",
		"顔の輪郭がぼやけています。",
	],
};

export function observedScene(scene: Report["scene"]) {
	if (!scene) return [];
	return (["lighting", "camera"] as const).flatMap((key) =>
		SCENE_OBSERVATIONS[key].includes(scene[key])
			? [
					{
						label: key === "lighting" ? "顔の照明" : "顔の向き・画質",
						value: scene[key],
					},
				]
			: [],
	);
}

type SummaryMetric = {
	label: string;
	value: string;
	source: string;
	window: { t0: number; t1: number } | null;
};

export function reportSummary(
	results: readonly StageResult[],
	scopes: readonly Scope[],
	duration: number,
): SummaryMetric[] {
	if (!scopes.includes("speech")) return [];
	const summary: SummaryMetric[] = [];
	const speech = stageStatus(results, "speech");
	const ratio = speech?.metrics.find(
		(metric) => metric.key === "speech.speech_ratio",
	);
	if (
		speech?.status === "ok" &&
		ratio?.unit === "ratio" &&
		typeof ratio.value === "number" &&
		ratio.value >= 0 &&
		ratio.value <= 1 &&
		Number.isFinite(duration) &&
		duration > 0
	) {
		summary.push({
			label: "動画全体に占める検出発話の割合",
			value: `${Math.round(ratio.value * 1000) / 10}%`,
			source:
				"音声認識。解析した音声から検出した発話時間を動画全体の時間で割った値",
			window: { t0: 0, t1: duration },
		});
	}
	if (!scopes.includes("expression")) return summary;
	const voice = stageStatus(results, "voice");
	const pitch = voice?.metrics.find(
		(metric) => metric.key === "voice.pitch_mean",
	);
	if (
		voice?.status === "ok" &&
		pitch?.unit === "hz" &&
		pitch.method === "pyin-median"
	) {
		const source = "声の調子。有声フレームの基本周波数";
		if (
			typeof pitch.value === "number" &&
			Number.isFinite(pitch.value) &&
			pitch.value > 0
		) {
			summary.push({
				label: "声の高さの中央値",
				value: `${Math.round(pitch.value * 10) / 10} Hz`,
				source,
				window: pitch.window,
			});
		} else if (pitch.value === null) {
			summary.push({
				label: "声の高さの中央値",
				value: "有声フレームが1秒に満たないため算出できません。",
				source,
				window: pitch.window,
			});
		}
	}
	return summary;
}
