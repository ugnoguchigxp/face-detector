import type { JobDetail } from "@shared/schemas/job.schema";
import { segmentsOf, stageStatus } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import { useMemo } from "react";
import {
	type MediaClock,
	StageNotice,
	SyncedVideo,
} from "../../components/analysis";
import { videoFileUrl } from "../../data";
import { LipsyncSection } from "./lipsync-section";
import { SpeechSummary } from "./speech-summary";
import { SpeechTimeline } from "./speech-timeline";
import { buildRows } from "./transcript-model";
import { TranscriptPanel } from "./transcript-panel";
import { VoiceSection } from "./voice-section";

export type SpeechPageProps = {
	job: JobDetail;
	results: StageResult[];
	clock: MediaClock;
};

/** 発話ページの中身。左に動画、右に文字起こし、下に時間軸と図。 */
export function SpeechPage({ job, results, clock }: SpeechPageProps) {
	const speech = stageStatus(results, "speech");
	const rows = useMemo(
		() =>
			buildRows(
				segmentsOf(results, "speech.utterance"),
				segmentsOf(results, "speech.word"),
			),
		[results],
	);
	const consentedForVoice =
		job.scopes.includes("speech") && job.scopes.includes("expression");
	return (
		<div className="flex flex-col gap-6">
			<div className="grid gap-4 lg:grid-cols-2">
				<SyncedVideo
					src={videoFileUrl(job.videoId)}
					clock={clock}
					className="w-full rounded-control bg-black"
				/>
				<section
					aria-label="文字起こし"
					className="flex min-w-0 flex-col gap-3"
				>
					<h3 className="m-0 text-base">文字起こし</h3>
					{speech?.status === "ok" ? (
						<>
							<SpeechSummary results={results} />
							<TranscriptPanel
								rows={rows}
								currentTime={clock.time}
								onSeek={clock.seek}
							/>
						</>
					) : (
						<StageNotice result={speech} stageLabel="文字起こし" />
					)}
				</section>
			</div>
			<section aria-label="時間軸" className="flex flex-col gap-3">
				<h3 className="m-0 text-base">時間軸</h3>
				<SpeechTimeline
					results={results}
					rows={rows}
					duration={clock.duration}
					currentTime={clock.time}
					onSeek={clock.seek}
				/>
			</section>
			<VoiceSection
				jobId={job.id}
				results={results}
				voice={stageStatus(results, "voice")}
				consented={consentedForVoice}
				duration={clock.duration}
				currentTime={clock.time}
				onSeek={clock.seek}
			/>
			<LipsyncSection
				jobId={job.id}
				results={results}
				lipsync={stageStatus(results, "lipsync")}
				rows={rows}
				duration={clock.duration}
				currentTime={clock.time}
				onSeek={clock.seek}
			/>
		</div>
	);
}
