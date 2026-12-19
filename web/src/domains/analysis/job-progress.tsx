import type { JobDetail, JobStage } from "@shared/schemas/job.schema";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
	ApiStatusError,
	isTerminalJobStatus,
	useCancelJobMutation,
	useJobEvents,
	useJobQuery,
} from "../../data";
import { overallProgress, toPercent } from "./progress-math";
import {
	JOB_STATUS_TEXT,
	jobErrorText,
	reasonText,
	STAGE_STATUS_TEXT,
	stageLabel,
} from "./stage-text";

function ProgressBar({ label, ratio }: { label: string; ratio: number }) {
	const percent = toPercent(ratio);
	return (
		<div className="progress-block">
			<div>
				<span>{label}</span>
				<span>{percent}%</span>
			</div>
			<div
				className="progress-track"
				role="progressbar"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
			>
				<div className="progress-fill" style={{ width: `${percent}%` }} />
			</div>
		</div>
	);
}

function StageRow({ stage }: { stage: JobStage }) {
	const name = stageLabel(stage.stage);
	const reason = reasonText(stage.reason);
	return (
		<li>
			<div>
				<strong>{name}</strong> <span>{STAGE_STATUS_TEXT[stage.status]}</span>
			</div>
			{stage.status === "running" ? (
				<>
					<ProgressBar label={`${name}の進み具合`} ratio={stage.progress} />
					{stage.note ? <p className="muted">{stage.note}</p> : null}
				</>
			) : null}
			{stage.status === "skipped" ? (
				<p className="muted">
					この動画では実行されませんでした{reason ? `（${reason}）` : ""}。
					{stage.message ? ` ${stage.message}` : ""}
				</p>
			) : null}
			{stage.status === "failed" ? (
				<p role="alert">
					この処理は失敗しました{reason ? `（${reason}）` : ""}。
					{stage.message ? ` ${stage.message}` : ""}
				</p>
			) : null}
		</li>
	);
}

function CancelControl({ job }: { job: JobDetail }) {
	const [confirming, setConfirming] = useState(false);
	const cancel = useCancelJobMutation(job.id);

	if (job.cancelRequested) {
		return (
			<p>
				停止しています…{" "}
				<button type="button" disabled>
					解析を中止
				</button>
			</p>
		);
	}
	if (!confirming) {
		return (
			<button type="button" onClick={() => setConfirming(true)}>
				解析を中止
			</button>
		);
	}
	const alreadyFinished =
		cancel.error instanceof ApiStatusError &&
		cancel.error.message === "already_finished";
	return (
		<fieldset>
			<legend>中止の確認</legend>
			<p>この解析を中止しますか？</p>
			<button
				type="button"
				disabled={cancel.isPending}
				onClick={() =>
					cancel.mutate(undefined, { onSuccess: () => setConfirming(false) })
				}
			>
				中止する
			</button>{" "}
			<button type="button" onClick={() => setConfirming(false)}>
				やめる
			</button>
			{cancel.error ? (
				<p role="alert">
					{alreadyFinished
						? "この解析はすでに終了しています。"
						: "中止できませんでした。時間をおいてもう一度お試しください。"}
				</p>
			) : null}
		</fieldset>
	);
}

function Outcome({ job, onClose }: { job: JobDetail; onClose: () => void }) {
	return (
		<div>
			{job.status === "succeeded" ? <p>解析が完了しました。</p> : null}
			{job.status === "canceled" ? <p>解析を中止しました。</p> : null}
			{job.status === "failed" ? (
				<p role="alert">解析に失敗しました。{jobErrorText(job.error)}。</p>
			) : null}
			<p>
				<Link
					to="/analyses/$jobId"
					params={{ jobId: job.id }}
					className="auth-open-button"
				>
					結果を見る
				</Link>{" "}
				<button type="button" onClick={onClose}>
					閉じる
				</button>
			</p>
		</div>
	);
}

type Props = { jobId: string; onClose: () => void };

/** 待機中・実行中（と、終わった直後）のジョブの進捗。 */
export function JobProgress({ jobId, onClose }: Props) {
	const jobQuery = useJobQuery(jobId);
	const job = jobQuery.data;
	const finished = job ? isTerminalJobStatus(job.status) : false;
	useJobEvents(jobId, !finished);

	if (!job) {
		return jobQuery.error ? (
			<p role="alert">解析の状態を読み込めませんでした。</p>
		) : (
			<p className="muted">読み込み中…</p>
		);
	}

	return (
		<section aria-label="解析の進捗">
			<h3>解析の進捗（{JOB_STATUS_TEXT[job.status]}）</h3>
			{job.status === "queued" ? (
				<p>
					順番を待っています（解析プログラムが起動していない場合は開始されません）
				</p>
			) : null}
			<ProgressBar label="全体の進み具合" ratio={overallProgress(job.stages)} />
			<ol>
				{job.stages.map((stage) => (
					<StageRow key={stage.stage} stage={stage} />
				))}
			</ol>
			{finished ? (
				<Outcome job={job} onClose={onClose} />
			) : (
				<CancelControl job={job} />
			)}
		</section>
	);
}
