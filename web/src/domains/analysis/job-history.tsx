import type { Job } from "@shared/schemas/job.schema";
import { Link } from "@tanstack/react-router";
import {
	formatDateTime,
	JOB_STATUS_TEXT,
	jobErrorText,
	scopeTitle,
} from "./stage-text";

/** 過去のジョブの一覧（新しい順）。0 件なら何も出さない。 */
export function JobHistory({ jobs }: { jobs: readonly Job[] }) {
	if (jobs.length === 0) return null;
	const sorted = [...jobs].sort((a, b) =>
		a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
	);
	return (
		<section aria-label="過去の解析">
			<h3>過去の解析</h3>
			<ul>
				{sorted.map((job) => (
					<li key={job.id}>
						<span>{formatDateTime(job.createdAt)}</span>
						{" / "}
						<span>{job.scopes.map(scopeTitle).join("、")}</span>
						{" / "}
						<span>{JOB_STATUS_TEXT[job.status]}</span>{" "}
						<Link to="/analyses/$jobId" params={{ jobId: job.id }}>
							結果を見る
						</Link>
						{job.error === "single_speaker_confirmation_required" ? (
							<p>{jobErrorText(job.error)}。</p>
						) : null}
					</li>
				))}
			</ul>
		</section>
	);
}
