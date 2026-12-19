import { ConfidenceBadge } from "./confidence-badge";
import type { MetricCardProps } from "./types";

/** 指標1つの表示。値がないときは「—」と、注記の最初の1件を理由として出す。 */
export function MetricCard({
	label,
	value,
	unit,
	confidence,
	notes = [],
	caption,
}: MetricCardProps) {
	const firstNote = notes[0];
	return (
		<div className="flex flex-col gap-1 rounded-control border border-border bg-surface p-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="m-0 text-sm font-medium text-muted-strong">{label}</h3>
				{confidence !== undefined ? (
					<ConfidenceBadge value={confidence} />
				) : null}
			</div>
			<p className="m-0 text-2xl font-semibold text-ink">
				<span>{value ?? "—"}</span>
				{value !== null && unit ? (
					<span className="ml-1 text-sm font-normal text-muted">{unit}</span>
				) : null}
			</p>
			{value === null ? (
				<p className="m-0 text-xs text-muted-strong">
					理由: {firstNote ?? "理由は記録されていません。"}
				</p>
			) : null}
			{value !== null && notes.length > 0 ? (
				<ul className="m-0 list-disc pl-4 text-xs text-muted-strong">
					{notes.map((note, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: 注記は表示専用で並べ替えない。
						<li key={`${index}-${note}`}>{note}</li>
					))}
				</ul>
			) : null}
			{caption ? <p className="m-0 text-xs text-muted">{caption}</p> : null}
		</div>
	);
}
