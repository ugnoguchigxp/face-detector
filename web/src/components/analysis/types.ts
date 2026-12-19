// FROZEN (F0): 変更禁止。契約 §9。
import type { StageResult } from "@shared/schemas/stage-result.schema";

export type MetricCardProps = {
	label: string;
	/** null は「値なし」。 */
	value: string | null;
	unit?: string;
	/** 0〜1。 */
	confidence?: number | null;
	/** 品質の注記。 */
	notes?: string[];
	/** 例: "参考値"。 */
	caption?: string;
};

export type ConfidenceBadgeProps = { value: number | null };

export type LineChartProps = {
	series: { name: string; t: number[]; y: (number | null)[] }[];
	unit?: string;
	height?: number;
	yDomain?: [number, number];
	/** 横軸の終わり（秒）。省略時は t の最大。 */
	duration?: number;
	currentTime?: number;
	onSeek?: (t: number) => void;
	ariaLabel: string;
};

export type SegmentTone = "neutral" | "positive" | "negative" | "warning";

export type SegmentTimelineProps = {
	duration: number;
	tracks: {
		id: string;
		label: string;
		segments: { t0: number; t1: number; label: string; tone?: SegmentTone }[];
	}[];
	currentTime?: number;
	onSeek?: (t: number) => void;
};

export type MediaClock = {
	time: number;
	duration: number;
	playing: boolean;
	seek(t: number): void;
	play(): void;
	pause(): void;
	bind(element: HTMLVideoElement | null): void;
};

export type SyncedVideoProps = {
	src: string;
	clock: MediaClock;
	className?: string;
};

/** skipped / failed / 未実行（null）の説明を出す。 */
export type StageNoticeProps = {
	result: StageResult | null;
	stageLabel: string;
};
