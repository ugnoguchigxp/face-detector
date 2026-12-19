import { memo, useCallback, useEffect, useRef, useState } from "react";
import { LOW_CONFIDENCE_THRESHOLD } from "./labels";
import {
	findActiveIndex,
	formatClock,
	splitAtWord,
	type TranscriptRow,
	transcriptText,
} from "./transcript-model";

/** 利用者が手でスクロールした直後に、自動スクロールを止める時間。 */
export const MANUAL_SCROLL_PAUSE_MS = 3000;

type RowProps = {
	row: TranscriptRow;
	current: boolean;
	/** 現在の行にだけ時刻を渡す（他の行は再描画しない）。 */
	time: number;
	onSeek: (t: number) => void;
	register: (index: number, element: HTMLLIElement | null) => void;
};

const TranscriptLine = memo(function TranscriptLine({
	row,
	current,
	time,
	onSeek,
	register,
}: RowProps) {
	const parts = current ? splitAtWord(row, time) : null;
	const low =
		row.confidence !== null && row.confidence < LOW_CONFIDENCE_THRESHOLD;
	return (
		<li ref={(element) => register(row.index, element)} className="m-0">
			<button
				type="button"
				onClick={() => onSeek(row.t0)}
				aria-current={current ? "true" : undefined}
				className={`flex w-full cursor-pointer items-baseline gap-2 rounded-control border px-2 py-1 text-left text-sm ${current ? "border-brand-border bg-brand-soft text-ink" : "border-transparent bg-transparent text-ink hover:bg-page"}`}
			>
				<span className="w-10 shrink-0 tabular-nums text-muted">
					{formatClock(row.t0)}
				</span>
				<span className="min-w-0 flex-1">
					{parts ? (
						<>
							{parts.before}
							<mark className="rounded-sm bg-amber-200 px-0.5 text-ink">
								{parts.word}
							</mark>
							{parts.after}
						</>
					) : (
						row.text
					)}
				</span>
				{row.confidence !== null ? (
					<span
						className={`shrink-0 text-xs ${low ? "rounded-pill border border-amber-300 bg-amber-50 px-1.5 text-amber-900" : "text-muted"}`}
						title={low ? "信頼度が低い発話です" : undefined}
					>
						{low ? "低信頼 " : "信頼度 "}
						{row.confidence.toFixed(2)}
					</span>
				) : null}
			</button>
		</li>
	);
});

export type TranscriptPanelProps = {
	rows: TranscriptRow[];
	currentTime: number;
	onSeek: (t: number) => void;
};

/** 文字起こし。行のクリックで動画がその時刻へ移り、再生中は現在の発話を強調して追従する。 */
export function TranscriptPanel({
	rows,
	currentTime,
	onSeek,
}: TranscriptPanelProps) {
	const elements = useRef(new Map<number, HTMLLIElement>());
	const manualScrollAt = useRef(Number.NEGATIVE_INFINITY);
	const [copyMessage, setCopyMessage] = useState<string | null>(null);
	const canCopy = Boolean(navigator.clipboard?.writeText);
	const currentIndex = findActiveIndex(rows, currentTime);

	const register = useCallback(
		(index: number, element: HTMLLIElement | null) => {
			if (element) elements.current.set(index, element);
			else elements.current.delete(index);
		},
		[],
	);

	useEffect(() => {
		if (currentIndex < 0) return;
		if (Date.now() - manualScrollAt.current < MANUAL_SCROLL_PAUSE_MS) return;
		const element = elements.current.get(currentIndex);
		// jsdom には scrollIntoView がない。
		if (typeof element?.scrollIntoView === "function") {
			element.scrollIntoView({ block: "nearest" });
		}
	}, [currentIndex]);

	const markManualScroll = () => {
		manualScrollAt.current = Date.now();
	};

	async function copy(withTimes: boolean) {
		try {
			await navigator.clipboard.writeText(transcriptText(rows, withTimes));
			setCopyMessage("コピーしました");
		} catch {
			setCopyMessage("コピーできませんでした");
		}
	}

	return (
		<div className="flex min-h-0 flex-col gap-2">
			{canCopy ? (
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						className="rounded-control border border-border bg-surface px-2 py-1 text-sm"
						onClick={() => void copy(true)}
					>
						全文をコピー（時刻つき）
					</button>
					<button
						type="button"
						className="rounded-control border border-border bg-surface px-2 py-1 text-sm"
						onClick={() => void copy(false)}
					>
						全文をコピー（時刻なし）
					</button>
					{copyMessage ? (
						<span role="status" className="text-sm text-muted-strong">
							{copyMessage}
						</span>
					) : null}
				</div>
			) : null}
			{rows.length === 0 ? (
				<p className="m-0 text-sm text-muted">
					文字に起こせた発話はありません。
				</p>
			) : (
				<ul
					aria-label="発話の一覧"
					className="m-0 flex max-h-96 list-none flex-col gap-0.5 overflow-y-auto p-0"
					onWheel={markManualScroll}
					onTouchMove={markManualScroll}
					onPointerDown={(event) => {
						// スクロールバーの操作（行の外）だけを手動のスクロールとみなす。
						if (event.target === event.currentTarget) markManualScroll();
					}}
				>
					{rows.map((row) => (
						<TranscriptLine
							key={row.index}
							row={row}
							current={row.index === currentIndex}
							time={row.index === currentIndex ? currentTime : -1}
							onSeek={onSeek}
							register={register}
						/>
					))}
				</ul>
			)}
		</div>
	);
}
