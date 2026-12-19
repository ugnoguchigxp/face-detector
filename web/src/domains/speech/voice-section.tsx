import { findArtifact, findMetric } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import type { ReactNode } from "react";
import { z } from "zod";
import { LineChart, MetricCard, StageNotice } from "../../components/analysis";
import {
	emotionLabel,
	VOICE_CONSENT_MESSAGE,
	VOICE_DISCLAIMER,
} from "./labels";
import {
	confidenceOf,
	notesOf,
	numberValue,
	percentValue,
	stringValue,
} from "./metric-values";
import { lineOf, TimeseriesBlock } from "./timeseries-block";

export type VoiceSectionProps = {
	jobId: string;
	results: StageResult[];
	voice: StageResult | null;
	/** `speech` と `expression` の両方が解析の対象に入っているか。 */
	consented: boolean;
	duration: number;
	currentTime: number;
	onSeek: (t: number) => void;
};

const distributionSchema = z.record(z.string(), z.number());

function distributionText(detail: Record<string, unknown>): string | null {
	const parsed = distributionSchema.safeParse(detail.distribution);
	if (!parsed.success) return null;
	return Object.entries(parsed.data)
		.sort((a, b) => b[1] - a[1])
		.map(([name, share]) => `${emotionLabel(name)} ${Math.round(share * 100)}%`)
		.join(" / ");
}

export function VoiceSection({
	jobId,
	results,
	voice,
	consented,
	duration,
	currentTime,
	onSeek,
}: VoiceSectionProps) {
	let body: ReactNode;
	if (!consented) {
		body = (
			<p role="status" className="m-0 text-sm text-muted-strong">
				{VOICE_CONSENT_MESSAGE}
			</p>
		);
	} else if (voice?.status !== "ok") {
		body = <StageNotice result={voice} stageLabel="声の調子" />;
	} else {
		const pitch = findMetric(results, "voice.pitch_mean");
		const pause = findMetric(results, "voice.pause_ratio");
		const emotion = findMetric(results, "voice.emotion_dominant");
		const pitchValue = numberValue(pitch);
		const sd = z.number().safeParse(pitch?.detail.sdSemitones);
		const emotionName = stringValue(emotion);
		const share = emotion ? distributionText(emotion.detail) : null;
		const path = findArtifact(results, "voice.pitch")?.artifact.path;
		body = (
			<>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
					<MetricCard
						label="声の高さの中央値"
						value={pitchValue === null ? null : String(Math.round(pitchValue))}
						unit="Hz"
						confidence={confidenceOf(pitch)}
						notes={notesOf(pitch)}
						caption={
							sd.success ? `ばらつき 約 ${sd.data.toFixed(1)} 半音` : undefined
						}
					/>
					<MetricCard
						label="間の割合"
						value={percentValue(pause)}
						unit="%"
						confidence={confidenceOf(pause)}
						notes={notesOf(pause)}
					/>
					<MetricCard
						label="声の感情（最も多い分類）"
						value={emotionName === null ? null : emotionLabel(emotionName)}
						confidence={confidenceOf(emotion)}
						notes={notesOf(emotion)}
						caption={share ? `参考値。内訳: ${share}` : "参考値"}
					/>
				</div>
				<TimeseriesBlock jobId={jobId} stage="voice" path={path}>
					{(data) => (
						<div className="flex flex-col gap-2">
							{[
								lineOf(data, "f0Hz", "声の高さ"),
								lineOf(data, "energyDb", "音量"),
							].map((line) =>
								line ? (
									<LineChart
										key={line.name}
										series={[line]}
										unit={line.name === "音量" ? "dB" : "Hz"}
										duration={duration > 0 ? duration : undefined}
										height={120}
										currentTime={currentTime}
										onSeek={onSeek}
										ariaLabel={`${line.name}の変化`}
									/>
								) : null,
							)}
						</div>
					)}
				</TimeseriesBlock>
				<p className="m-0 text-sm text-muted-strong">{VOICE_DISCLAIMER}</p>
			</>
		);
	}
	return (
		<section aria-label="声の調子" className="flex flex-col gap-3">
			<h3 className="m-0 text-base">声の調子</h3>
			{body}
		</section>
	);
}
