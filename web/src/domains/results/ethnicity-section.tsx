import { findMetric, stageStatus } from "@shared/schemas/result-select";
import { ConfidenceBadge } from "../../components/analysis";
import { Disclosure, SECTION_CLASS } from "./section-frame";
import type { SectionProps } from "./types";
import {
	detailNumbers,
	detailString,
	ETHNICITY_CAVEAT_FALLBACK,
	formatFixed,
	NO_CLEAR_ESTIMATE_TEXT,
	probabilityRows,
} from "./view-model";

/**
 * 人種の推定。ジョブの同意項目に `ethnicity` があり、結果（`ok`）があるときだけ存在する。
 * それ以外では何も出さない（案内も出さない）。初期状態は折りたたみ。
 */
export function EthnicitySection({ results, scopes }: SectionProps) {
	if (!scopes.includes("ethnicity")) return null;
	if (stageStatus(results, "ethnicity")?.status !== "ok") return null;
	const metric = findMetric(results, "ethnicity.estimate");
	if (metric === null) return null;
	const caveat =
		detailString(metric.detail, "caveat") ?? ETHNICITY_CAVEAT_FALLBACK;
	const probabilities = detailNumbers(metric.detail, "probabilities");
	const rows = probabilities ? probabilityRows(probabilities) : [];
	return (
		<section aria-label="人種の推定" className={SECTION_CLASS}>
			<Disclosure summary="個別に同意された項目です。表示する">
				<div className="flex flex-col gap-3">
					<h2 className="m-0 text-lg font-semibold text-ink">人種の推定</h2>
					<p
						role="note"
						className="m-0 rounded-control border border-amber-300 bg-amber-50 p-3 text-base font-semibold text-amber-900"
					>
						{caveat}
					</p>
					<ConfidenceBadge value={metric.confidence} />
					{metric.value === null || rows.length === 0 ? (
						<p className="m-0 text-sm text-muted-strong">
							{NO_CLEAR_ESTIMATE_TEXT}
						</p>
					) : (
						<ul className="m-0 flex list-none flex-col gap-1 p-0">
							{rows.map((row) => (
								<li key={row.id} className="flex items-center gap-2 text-sm">
									<span className="w-32 shrink-0">{row.label}</span>
									<span
										aria-hidden="true"
										className="h-3 min-w-0 flex-1 rounded-sm bg-page"
									>
										<span
											className="block h-full rounded-sm bg-brand"
											style={{ width: `${row.percent}%` }}
										/>
									</span>
									<span className="w-14 shrink-0 text-right">
										{formatFixed(row.percent, 1)}%
									</span>
								</li>
							))}
						</ul>
					)}
					{metric.quality.notes.length > 0 ? (
						<ul className="m-0 list-disc pl-5 text-xs text-muted-strong">
							{metric.quality.notes.map((note, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: 注記は表示専用で並べ替えない。
								<li key={`${index}-${note}`}>{note}</li>
							))}
						</ul>
					) : null}
				</div>
			</Disclosure>
		</section>
	);
}
