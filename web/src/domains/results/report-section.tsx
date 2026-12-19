import type { Report } from "@shared/schemas/report.schema";
import { reportSchema } from "@shared/schemas/report.schema";
import { findArtifact } from "@shared/schemas/result-select";
import { ConfidenceBadge } from "../../components/analysis";
import { useArtifactJson } from "../../data";
import { observedScene, reportSummary } from "./report-summary";
import { SectionFrame } from "./section-frame";
import type { SectionClock, SectionProps } from "./types";
import { evidenceTimeText } from "./view-model";

function Findings({
	report,
	clock,
	showScene,
}: {
	report: Report;
	clock: SectionClock;
	showScene: boolean;
}) {
	const findings = report.findings.filter(
		(finding) => finding.id !== "speaker_mismatch",
	);
	const scene = showScene ? observedScene(report.scene) : [];
	return (
		<>
			{findings.length === 0 ? (
				<p className="m-0 text-sm text-muted-strong">
					特記する所見はありません
				</p>
			) : (
				<ul className="m-0 flex list-none flex-col gap-3 p-0">
					{findings.map((finding) => (
						<li
							key={finding.id}
							className="flex flex-col gap-2 rounded-control border border-border p-3"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h3 className="m-0 text-base font-medium text-ink">
									{finding.title}
								</h3>
								<ConfidenceBadge value={finding.confidence} />
							</div>
							<p className="m-0 text-sm text-ink">{finding.statement}</p>
							<ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-strong">
								{finding.evidence.map((evidence, index) => {
									const time = evidenceTimeText(evidence.t0, evidence.t1);
									return (
										// biome-ignore lint/suspicious/noArrayIndexKey: 根拠は表示専用で並べ替えない。
										<li key={`${index}-${evidence.source}`}>
											{evidence.t0 === null || time === null ? (
												evidence.text
											) : (
												<button
													type="button"
													title={`動画の ${time} へ移動`}
													onClick={() => clock.seek(evidence.t0 as number)}
													className="cursor-pointer border-0 bg-transparent p-0 text-left text-sm text-brand-strong underline"
												>
													{evidence.text}（{time}）
												</button>
											)}
										</li>
									);
								})}
							</ul>
						</li>
					))}
				</ul>
			)}
			{scene.length > 0 ? (
				<dl className="m-0 grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[6rem_1fr]">
					{scene.map(({ label, value }) => (
						<div key={label} className="contents">
							<dt className="text-muted-strong">{label}</dt>
							<dd className="m-0 text-ink">{value}</dd>
						</div>
					))}
				</dl>
			) : null}
			{report.narrative ? (
				<p className="m-0 text-sm text-ink">
					{findings.length < report.findings.length
						? "旧方式で作成された説明文には話者の推定が含まれる可能性があるため、表示を省いています。"
						: report.narrative}
				</p>
			) : null}
			<p role="note" className="m-0 text-xs text-muted-strong">
				{report.disclaimer}
			</p>
		</>
	);
}

function ReportBody({ jobId, results, clock, scopes }: SectionProps) {
	const found = findArtifact(results, "report.report");
	const query = useArtifactJson(
		jobId,
		"report",
		found?.artifact.path,
		reportSchema,
	);
	if (found === null) {
		return (
			<p className="m-0 text-sm text-muted-strong">
				所見レポートのファイルが結果に含まれていません。
			</p>
		);
	}
	if (query.isPending) {
		return (
			<p role="status" className="m-0 text-sm text-muted">
				所見レポートを読み込み中…
			</p>
		);
	}
	if (query.error) {
		return (
			<p role="alert" className="m-0 text-sm text-danger">
				所見レポートを読み込めませんでした。
			</p>
		);
	}
	return (
		<Findings
			report={query.data}
			clock={clock}
			showScene={scopes.includes("appearance")}
		/>
	);
}

export function ReportSection(props: SectionProps) {
	const summary = reportSummary(
		props.results,
		props.scopes,
		props.clock.duration,
	);
	return (
		<>
			{summary.length > 0 ? (
				<section
					aria-labelledby="report-summary-heading"
					className="flex flex-col gap-2"
				>
					<h2 id="report-summary-heading" className="m-0 text-base">
						参考集計
					</h2>
					<dl className="m-0 flex flex-col gap-2">
						{summary.map(({ label, value, source, window }) => (
							<div key={label}>
								<dt>{label}</dt>
								<dd className="m-0 font-medium">{value}</dd>
								<dd className="m-0 text-xs text-muted-strong">
									{source}
									{window
										? `（${evidenceTimeText(window.t0, window.t1)}）`
										: null}
								</dd>
							</div>
						))}
					</dl>
				</section>
			) : null}
			<SectionFrame
				title="所見レポート"
				stage="report"
				results={props.results}
				scopes={props.scopes}
			>
				{() => <ReportBody {...props} />}
			</SectionFrame>
		</>
	);
}
