import type { FacePartsSpec } from "@shared/schemas/faceparts.schema";
import { ConfidenceBadge } from "../../components/analysis";
import { PanelSection } from "./panel-section";
import { buildMeasureGroups, LOW_CONFIDENCE_THRESHOLD } from "./view-model";

const CELL = "border-b border-border px-2 py-1.5 text-left align-top";
const NUMBER_CELL = `${CELL} whitespace-nowrap tabular-nums`;

/** パーツごとの寸法の表。左右（本人から見て）のある項目は左・右を並べる。 */
export function PartTable({ spec }: { spec: FacePartsSpec }) {
	const groups = buildMeasureGroups(spec);
	return (
		<PanelSection label="パーツごとの寸法">
			<p className="m-0 text-xs text-muted-strong">
				左・右は本人から見た左右です。信頼度が {LOW_CONFIDENCE_THRESHOLD}{" "}
				未満の行には「信頼度が低い」と表示します。
			</p>
			{groups.map((group) => (
				<div key={group.id} className="overflow-x-auto">
					<table
						aria-label={group.title}
						data-group={group.id}
						className="w-full border-collapse text-sm"
					>
						<caption className="pb-1 text-left text-sm font-semibold text-ink">
							{group.title}
						</caption>
						<thead>
							<tr className="bg-page text-xs text-muted-strong">
								<th scope="col" className={CELL}>
									項目
								</th>
								<th scope="col" className={CELL}>
									左右
								</th>
								<th scope="col" className={CELL}>
									値
								</th>
								<th scope="col" className={CELL}>
									単位
								</th>
								<th scope="col" className={CELL}>
									信頼度
								</th>
								<th scope="col" className={CELL}>
									ばらつき（sd）
								</th>
							</tr>
						</thead>
						<tbody>
							{group.rows.map((item) => (
								<tr
									key={item.key}
									data-measure={item.key}
									data-low-confidence={item.lowConfidence ? "true" : "false"}
									className={item.lowConfidence ? "bg-amber-50" : undefined}
								>
									<th scope="row" className={`${CELL} font-normal`}>
										{item.label}
										{item.lowConfidence ? (
											<span className="ml-2 inline-block rounded-pill border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-900">
												信頼度が低い
											</span>
										) : null}
									</th>
									<td className={CELL}>{item.sideLabel}</td>
									<td className={NUMBER_CELL}>{item.value}</td>
									<td className={CELL}>{item.unit}</td>
									<td className={CELL}>
										<ConfidenceBadge value={item.confidence} />
									</td>
									<td className={NUMBER_CELL}>{item.sd}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			))}
		</PanelSection>
	);
}
