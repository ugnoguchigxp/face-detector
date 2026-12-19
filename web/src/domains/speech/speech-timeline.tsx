import { segmentsOf } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import {
	SegmentTimeline,
	type SegmentTimelineProps,
} from "../../components/analysis";
import { emotionLabel } from "./labels";
import type { TranscriptRow } from "./transcript-model";

export type SpeechTimelineProps = {
	results: StageResult[];
	rows: TranscriptRow[];
	/** 動画の長さ（秒）。分からない間は 0。 */
	duration: number;
	currentTime: number;
	onSeek: (t: number) => void;
};

type Track = SegmentTimelineProps["tracks"][number];

/** 発話、音声と口の動きが重なる区間、声の感情、読唇を並べる時間軸。 */
export function SpeechTimeline({
	results,
	rows,
	duration,
	currentTime,
	onSeek,
}: SpeechTimelineProps) {
	const speaking = segmentsOf(results, "lipsync.speaking");
	const emotions = segmentsOf(results, "voice.emotion");
	const lips = segmentsOf(results, "lipsync.utterance");
	const tracks: Track[] = [
		{
			id: "utterance",
			label: "発話",
			segments: rows.map((row) => ({
				t0: row.t0,
				t1: row.t1,
				label: row.text,
			})),
		},
		{
			id: "speaking",
			label: "音声と口の動きが重なる区間",
			segments: speaking.map((segment) => ({
				t0: segment.t0,
				t1: segment.t1,
				label: "話している",
				tone: "positive" as const,
			})),
		},
		{
			id: "emotion",
			label: "声の感情",
			segments: emotions.map((segment) => ({
				t0: segment.t0,
				t1: segment.t1,
				label: emotionLabel(segment.label),
			})),
		},
	];
	if (lips.length > 0) {
		tracks.push({
			id: "lipreading",
			label: "読唇",
			segments: lips.map((segment) => ({
				t0: segment.t0,
				t1: segment.t1,
				label: segment.label,
				tone: "warning" as const,
			})),
		});
	}
	const ends = tracks.flatMap((track) => track.segments.map((s) => s.t1));
	const span = duration > 0 ? duration : Math.max(1, ...ends);
	return (
		<SegmentTimeline
			duration={span}
			tracks={tracks}
			currentTime={currentTime}
			onSeek={onSeek}
		/>
	);
}
