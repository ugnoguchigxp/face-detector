import type { ReactNode } from "react";
import { SyncedVideo, useMediaClock } from "../components/analysis";
import { useJobQuery, useResultsQuery, videoFileUrl } from "../data";
import { AppearanceSection } from "../domains/results/appearance-section";
import { EthnicitySection } from "../domains/results/ethnicity-section";
import { ExpressionSection } from "../domains/results/expression-section";
import { QualitySection } from "../domains/results/quality-section";
import { ReportSection } from "../domains/results/report-section";
import { PAGE_NOTICE } from "../domains/results/view-model";
import { VitalsSection } from "../domains/results/vitals-section";

/** 解析結果の最初のページ。動画と全ての図が1つの時計を共有する。 */
export function ResultsView({ jobId }: { jobId: string }) {
	const jobQuery = useJobQuery(jobId);
	const resultsQuery = useResultsQuery(jobId);
	const clock = useMediaClock();
	const job = jobQuery.data;
	const results = resultsQuery.data;

	let body: ReactNode;
	if (jobQuery.error || resultsQuery.error) {
		body = (
			<p role="alert" className="m-0 text-danger">
				結果を読み込めませんでした。時間をおいて、もう一度お試しください。
			</p>
		);
	} else if (!job || !results) {
		body = (
			<p role="status" className="m-0 text-muted">
				読み込み中…
			</p>
		);
	} else {
		const props = { jobId, results, scopes: job.scopes, clock };
		body = (
			<>
				<SyncedVideo
					src={videoFileUrl(job.videoId)}
					clock={clock}
					className="max-h-[60vh] w-full rounded-control bg-black"
				/>
				<VitalsSection {...props} />
				<AppearanceSection {...props} />
				<ExpressionSection {...props} />
				<ReportSection {...props} />
				<EthnicitySection {...props} />
				<QualitySection {...props} />
			</>
		);
	}

	return (
		<section
			aria-label="概要"
			data-job-id={jobId}
			className="flex flex-col gap-4"
		>
			<h2 className="sr-only">概要</h2>
			<p role="note" className="m-0 text-sm text-muted-strong">
				{PAGE_NOTICE}
			</p>
			{body}
		</section>
	);
}
