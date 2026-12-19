import type { FacePartsSpec } from "@shared/schemas/faceparts.schema";
import { CopyButton } from "./copy-button";
import { PanelSection } from "./panel-section";
import { buildKeypointCsv, buildKeypointRows } from "./view-model";

const CELL = "border-b border-border px-2 py-1 text-left";

/** 特徴点の座標の表（折りたたみ）と、CSV としてコピーするボタン。 */
export function KeypointTable({ spec }: { spec: FacePartsSpec }) {
	return (
		<PanelSection label="特徴点の座標">
			<CopyButton text={buildKeypointCsv(spec)} label="CSV としてコピー" />
			<details>
				<summary className="cursor-pointer text-sm font-medium">
					座標の一覧を開く（x、y、z。単位は mm）
				</summary>
				<p className="mt-2 text-xs text-muted-strong">
					原点は両瞳孔の中点。+x は本人の左、+y は上、+z は顔の前方です。
				</p>
				<div className="overflow-x-auto">
					<table
						aria-label="特徴点の座標"
						className="w-full border-collapse text-sm"
					>
						<thead>
							<tr className="bg-page text-xs text-muted-strong">
								<th scope="col" className={CELL}>
									名前
								</th>
								<th scope="col" className={CELL}>
									識別子
								</th>
								<th scope="col" className={CELL}>
									x
								</th>
								<th scope="col" className={CELL}>
									y
								</th>
								<th scope="col" className={CELL}>
									z
								</th>
							</tr>
						</thead>
						<tbody>
							{buildKeypointRows(spec).map((item) => (
								<tr key={item.name} data-keypoint={item.name}>
									<th scope="row" className={`${CELL} font-normal`}>
										{item.label}
									</th>
									<td className={CELL}>
										<code className="text-xs">{item.name}</code>
									</td>
									<td className={`${CELL} tabular-nums`}>{item.x}</td>
									<td className={`${CELL} tabular-nums`}>{item.y}</td>
									<td className={`${CELL} tabular-nums`}>{item.z}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</details>
		</PanelSection>
	);
}
