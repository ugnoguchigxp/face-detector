import type { ReactNode } from "react";
import { useMediaClock } from "../components/analysis";
import { useJobQuery, useResultsQuery } from "../data";
import { SPEECH_OUT_OF_SCOPE_MESSAGE } from "../domains/speech/labels";
import { SpeechPage } from "../domains/speech/speech-page";

// 発話ページ。動画と図が時刻を共有する（`useMediaClock`）。
export function SpeechView({ jobId }: { jobId: string }) {
	const clock = useMediaClock();
	const jobQuery = useJobQuery(jobId);
	const resultsQuery = useResultsQuery(jobId);
	const job = jobQuery.data;

	let body: ReactNode;
	if (jobQuery.error || (!jobQuery.isPending && !job)) {
		body = <p className="muted">解析を読み込めませんでした。</p>;
	} else if (!job) {
		body = <p className="muted">読み込み中…</p>;
	} else if (!job.scopes.includes("speech")) {
		body = <p className="muted">{SPEECH_OUT_OF_SCOPE_MESSAGE}</p>;
	} else if (resultsQuery.error) {
		body = <p className="muted">解析結果を読み込めませんでした。</p>;
	} else if (!resultsQuery.data) {
		body = <p className="muted">読み込み中…</p>;
	} else {
		body = <SpeechPage job={job} results={resultsQuery.data} clock={clock} />;
	}

	return (
		<section aria-label="発話" data-job-id={jobId}>
			<h2>発話</h2>
			{body}
		</section>
	);
}
