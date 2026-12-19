import {
	findArtifact,
	findMetric,
	segmentsOf,
} from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import type { ReactNode } from "react";
import { LineChart, MetricCard, StageNotice } from "../../components/analysis";
import {
	isVsrState,
	LOW_MOUTH_AUDIO_OVERLAP,
	VSR_DISCLAIMER,
	VSR_MESSAGES,
} from "./labels";
import {
	confidenceOf,
	notesOf,
	numberValue,
	percentValue,
	stringValue,
} from "./metric-values";
import { lineOf, TimeseriesBlock } from "./timeseries-block";
import {
	agreementPercent,
	type DiffToken,
	diffWords,
	offsetText,
	pairWithAsr,
	type TranscriptRow,
} from "./transcript-model";

const LOW_OVERLAP_RATIO = 0.5;
const EXTRACTED_AUDIO_METHOD = "mouth-motion-over-extracted-audio";
const LEGACY_SPEAKER_NOTE =
	"音声はあるが口が動いていない時間が長く、対象者以外が話している可能性があります";

export type LipsyncSectionProps = {
	jobId: string;
	results: StageResult[];
	lipsync: StageResult | null;
	rows: TranscriptRow[];
	duration: number;
	currentTime: number;
	onSeek: (t: number) => void;
};

function Tokens({ tokens }: { tokens: DiffToken[] }) {
	return (
		<>
			{tokens.map((token, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: 語の並びは表示専用で並べ替えない。
				<span key={`${index}-${token.text}`}>
					{index > 0 ? " " : ""}
					{token.same ? (
						token.text
					) : (
						<mark className="rounded-sm bg-amber-200 px-0.5 text-ink">
							{token.text}
						</mark>
					)}
				</span>
			))}
		</>
	);
}

function LipreadingPairs({
	rows,
	results,
	onSeek,
}: {
	rows: TranscriptRow[];
	results: StageResult[];
	onSeek: (t: number) => void;
}) {
	const lines = pairWithAsr(rows, segmentsOf(results, "lipsync.utterance"));
	if (lines.length === 0) {
		return (
			<p className="m-0 text-sm text-muted">読唇で得られた文はありません。</p>
		);
	}
	return (
		<ul className="m-0 flex list-none flex-col gap-2 p-0">
			{lines.map((line) => {
				const diff =
					line.asrText === null ? null : diffWords(line.asrText, line.vsrText);
				return (
					<li
						key={`${line.t0}-${line.t1}`}
						className="grid grid-cols-1 gap-2 rounded-control border border-border bg-surface p-2 text-sm sm:grid-cols-2"
					>
						<div>
							<p className="m-0 text-xs text-muted">音声認識</p>
							<p className="m-0">
								{diff ? (
									<Tokens tokens={diff.left} />
								) : (
									<span className="text-muted">対応する発話はありません</span>
								)}
							</p>
						</div>
						<div>
							<p className="m-0 text-xs text-muted">
								読唇（実験的・誤りを含みます）
							</p>
							<p className="m-0 text-muted-strong">
								<button
									type="button"
									className="mr-1 cursor-pointer border-0 bg-transparent p-0 text-xs text-brand-strong underline"
									onClick={() => onSeek(line.t0)}
								>
									この時刻へ
								</button>
								{diff ? <Tokens tokens={diff.right} /> : line.vsrText}
							</p>
						</div>
					</li>
				);
			})}
		</ul>
	);
}

function Lipreading({
	rows,
	results,
	onSeek,
}: Pick<LipsyncSectionProps, "rows" | "results" | "onSeek">) {
	const metric = findMetric(results, "lipsync.vsr_state");
	const raw = stringValue(metric);
	if (!isVsrState(raw)) {
		return <p className="m-0 text-sm text-muted">読唇の結果はありません。</p>;
	}
	if (raw !== "ok") {
		return (
			<p role="status" className="m-0 text-sm text-muted-strong">
				{VSR_MESSAGES[raw]}
			</p>
		);
	}
	const wer = metric?.detail.werVsAsr;
	return (
		<div className="flex flex-col gap-2">
			<p className="m-0 flex flex-wrap items-center gap-2 text-sm text-muted-strong">
				<span className="rounded-pill border border-amber-300 bg-amber-50 px-2 text-xs text-amber-900">
					実験的な機能
				</span>
				{VSR_DISCLAIMER}
			</p>
			{typeof wer === "number" && Number.isFinite(wer) ? (
				<p className="m-0 text-sm text-muted-strong">
					音声認識の文との一致率: {agreementPercent(wer)}%
				</p>
			) : null}
			<LipreadingPairs rows={rows} results={results} onSeek={onSeek} />
		</div>
	);
}

export function LipsyncSection({
	jobId,
	results,
	lipsync,
	rows,
	duration,
	currentTime,
	onSeek,
}: LipsyncSectionProps) {
	let body: ReactNode;
	if (lipsync?.status !== "ok") {
		body = <StageNotice result={lipsync} stageLabel="口の動きと読唇" />;
	} else {
		const offset = findMetric(results, "lipsync.av_offset");
		const sync = findMetric(results, "lipsync.sync_confidence");
		const ratio = findMetric(results, "lipsync.subject_speaking_ratio");
		const offsetValue = numberValue(offset);
		const syncValue = numberValue(sync);
		const ratioValue = numberValue(ratio);
		const extracted = ratio?.method === EXTRACTED_AUDIO_METHOD;
		const legacy = ratio !== null && !extracted;
		const ratioLabel = extracted
			? "抽出音声と口の動きの一致率"
			: `音声と口の動きの一致率${legacy ? "（旧方式）" : ""}`;
		const path = findArtifact(results, "lipsync.mouth_audio")?.artifact.path;
		body = (
			<>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
					<MetricCard
						label="音声と映像のずれ"
						value={
							offsetValue === null
								? null
								: `${offsetValue > 0 ? "+" : ""}${Math.round(offsetValue)}`
						}
						unit="ms"
						confidence={confidenceOf(offset)}
						notes={notesOf(offset)}
						caption={offsetText(offsetValue) ?? undefined}
					/>
					<MetricCard
						label="同期の信頼度"
						value={syncValue === null ? null : syncValue.toFixed(2)}
						notes={notesOf(sync)}
					/>
					<MetricCard
						label={ratioLabel}
						value={percentValue(ratio)}
						unit="%"
						confidence={confidenceOf(ratio)}
						notes={notesOf(ratio).filter(
							(note) =>
								note !== LEGACY_SPEAKER_NOTE &&
								note !== LOW_MOUTH_AUDIO_OVERLAP,
						)}
						caption={
							extracted
								? "口の動きをもとに抽出した音声のうち、口の動きと重なった時間の割合です。誰が話したかは判定できません。"
								: legacy
									? "計算に使った音声の抽出条件は確認できません。誰が話したかは判定できません。"
									: undefined
						}
					/>
				</div>
				{ratioValue !== null && ratioValue < LOW_OVERLAP_RATIO ? (
					<p
						role="status"
						className="m-0 rounded-control border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
					>
						{LOW_MOUTH_AUDIO_OVERLAP}
					</p>
				) : null}
				<TimeseriesBlock jobId={jobId} stage="lipsync" path={path}>
					{(data) => {
						const series = [
							lineOf(data, "mouth", "口の開き"),
							lineOf(data, "audio", "音声の大きさ"),
						].flatMap((line) => (line ? [line] : []));
						return (
							<LineChart
								series={series}
								duration={duration > 0 ? duration : undefined}
								height={140}
								currentTime={currentTime}
								onSeek={onSeek}
								ariaLabel="口の動きと音声の大きさ"
							/>
						);
					}}
				</TimeseriesBlock>
				<div className="flex flex-col gap-2">
					<h4 className="m-0 text-sm">読唇</h4>
					<Lipreading rows={rows} results={results} onSeek={onSeek} />
				</div>
			</>
		);
	}
	return (
		<section aria-label="口の動きと読唇" className="flex flex-col gap-3">
			<h3 className="m-0 text-base">口の動きと読唇</h3>
			{body}
		</section>
	);
}
