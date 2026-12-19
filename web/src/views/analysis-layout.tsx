import type { JobStatus } from "@shared/schemas/job.schema";
import { Link, Outlet } from "@tanstack/react-router";
import {
	ApiStatusError,
	isTerminalJobStatus,
	useJobEvents,
	useJobQuery,
} from "../data";

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
	queued: "待機中",
	running: "解析中",
	succeeded: "完了",
	failed: "失敗",
	canceled: "中止",
};

const tabs = [
	{ to: "/analyses/$jobId", label: "概要", exact: true },
	{ to: "/analyses/$jobId/speech", label: "発話", exact: false },
	{ to: "/analyses/$jobId/faceparts", label: "顔パーツ", exact: false },
] as const;

// 解析結果の3ページに共通の枠（F0）。ジョブの見出しとタブを出し、中身は子のルートが描く。
export function AnalysisLayout({ jobId }: { jobId: string }) {
	const jobQuery = useJobQuery(jobId);
	const job = jobQuery.data;
	useJobEvents(
		jobId,
		Boolean(job) && !isTerminalJobStatus(job?.status ?? "queued"),
	);

	if (jobQuery.isPending) {
		return (
			<main className="center-shell">
				<div className="muted">読み込み中…</div>
			</main>
		);
	}

	if (jobQuery.error || !job) {
		const notFound =
			jobQuery.error instanceof ApiStatusError && jobQuery.error.status === 404;
		return (
			<main className="center-shell">
				<section className="signed-in-panel">
					<h1>
						{notFound ? "解析が見つかりません" : "解析を読み込めませんでした"}
					</h1>
					<Link to="/videos" className="auth-open-button">
						動画の一覧へ
					</Link>
				</section>
			</main>
		);
	}

	return (
		<main className="detail-shell">
			<header className="detail-header">
				<div>
					<Link
						to="/videos/$videoId"
						params={{ videoId: job.videoId }}
						className="muted"
					>
						← 動画に戻る
					</Link>
					<h1>解析結果</h1>
				</div>
				<p className="job-status" data-status={job.status}>
					状態: {JOB_STATUS_LABELS[job.status]}
				</p>
			</header>
			<nav className="menu-nav" aria-label="解析結果のページ">
				{tabs.map((tab) => (
					<Link
						key={tab.to}
						to={tab.to}
						params={{ jobId }}
						className="menu-link"
						activeProps={{ className: "menu-link active" }}
						activeOptions={{ exact: tab.exact }}
					>
						{tab.label}
					</Link>
				))}
			</nav>
			<Outlet />
		</main>
	);
}
