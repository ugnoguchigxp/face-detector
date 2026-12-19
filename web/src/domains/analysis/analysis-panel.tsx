import type { JobStatus } from "@shared/schemas/job.schema";
import { useState } from "react";
import { useJobsQuery, useVideoQuery } from "../../data";
import { JobHistory } from "./job-history";
import { JobProgress } from "./job-progress";
import { StartForm } from "./start-form";

function isActiveStatus(status: JobStatus): boolean {
	return status === "queued" || status === "running";
}

/** 解析の開始・進捗・中止・履歴（動画の詳細ページの中に置かれる）。 */
export function AnalysisPanel({ videoId }: { videoId: string }) {
	const videoQuery = useVideoQuery(videoId);
	const jobsQuery = useJobsQuery(videoId);
	// 画面に出している（待機中・実行中、または終わった直後の）ジョブ。
	const [shownJobId, setShownJobId] = useState<string | null>(null);

	const consent = videoQuery.data?.consent ?? null;
	const jobs = jobsQuery.data ?? [];
	const active = jobs.find((job) => isActiveStatus(job.status));
	if (active && active.id !== shownJobId) setShownJobId(active.id);

	return (
		<section aria-label="解析" data-video-id={videoId}>
			<h2>解析</h2>
			{renderBody()}
		</section>
	);

	function renderBody() {
		if (videoQuery.isPending || jobsQuery.isPending) {
			return <p className="muted">読み込み中…</p>;
		}
		if (videoQuery.error || jobsQuery.error) {
			return <p role="alert">解析の状態を読み込めませんでした。</p>;
		}
		if (!consent) {
			return <p>解析を始めるには、先に同意を記録してください。</p>;
		}
		if (consent.method === "written" && !consent.hasEvidence) {
			return <p>同意の証拠のファイルを追加すると、解析を開始できます。</p>;
		}
		return (
			<>
				{shownJobId ? (
					<JobProgress
						key={shownJobId}
						jobId={shownJobId}
						onClose={() => setShownJobId(null)}
					/>
				) : null}
				{active ? null : (
					<>
						<StartForm
							key={videoId}
							videoId={videoId}
							consentedScopes={consent.scopes}
							onStarted={setShownJobId}
						/>
						<JobHistory jobs={jobs} />
					</>
				)}
			</>
		);
	}
}
