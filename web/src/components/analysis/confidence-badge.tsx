import type { ConfidenceBadgeProps } from "./types";

export type ConfidenceLevel = "high" | "medium" | "low";

export function confidenceLevel(value: number): ConfidenceLevel {
	if (value >= 0.7) return "high";
	if (value >= 0.4) return "medium";
	return "low";
}

const LEVELS: Record<ConfidenceLevel, { text: string; className: string }> = {
	high: {
		text: "高",
		className: "border-brand-border bg-brand-soft text-brand-strong",
	},
	medium: {
		text: "中",
		className: "border-amber-300 bg-amber-50 text-amber-900",
	},
	low: {
		text: "低",
		className: "border-border-strong bg-page text-muted-strong",
	},
};

const BASE =
	"inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-xs font-medium whitespace-nowrap";

/** 信頼度を、文字（高・中・低）と数値で出す。色だけで区別しない。 */
export function ConfidenceBadge({ value }: ConfidenceBadgeProps) {
	if (value === null || !Number.isFinite(value)) {
		return (
			<span className={`${BASE} border-border-strong bg-page text-muted`}>
				信頼度なし
			</span>
		);
	}
	const level = LEVELS[confidenceLevel(value)];
	return (
		<span className={`${BASE} ${level.className}`}>
			<span>信頼度 {level.text}</span>
			<span>{Math.min(1, Math.max(0, value)).toFixed(2)}</span>
		</span>
	);
}
