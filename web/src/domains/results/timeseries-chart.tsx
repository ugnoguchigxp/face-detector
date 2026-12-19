import { timeseriesSchema } from "@shared/schemas/stage-result.schema";
import type { StageName } from "@shared/schemas/stages";
import { useState } from "react";
import { LineChart } from "../../components/analysis";
import { useArtifactJson } from "../../data";
import type { SectionClock } from "./types";
import { chartSeries, initialSeriesNames } from "./view-model";

type TimeseriesChartProps = {
	jobId: string;
	stage: StageName;
	path: string;
	clock: SectionClock;
	ariaLabel: string;
	unit?: string;
	yDomain?: [number, number];
	/** 表示する系列。省略時は全部。 */
	names?: readonly string[];
	/** 系列名 → 表示名。 */
	nameOf?: (name: string) => string;
	/** 指定すると、系列を選んで追加できる（初期表示はこの系列）。 */
	selectable?: { defaults: readonly string[] };
};

const identity = (name: string) => name;

/** 時系列の図。データはこの部品が描かれたときに取得する（折りたたみの中に置く）。 */
export function TimeseriesChart({
	jobId,
	stage,
	path,
	clock,
	ariaLabel,
	unit,
	yDomain,
	names,
	nameOf = identity,
	selectable,
}: TimeseriesChartProps) {
	const query = useArtifactJson(jobId, stage, path, timeseriesSchema);
	const [picked, setPicked] = useState<string[] | null>(null);

	if (query.isPending) {
		return (
			<p role="status" className="m-0 text-sm text-muted">
				図を読み込み中…
			</p>
		);
	}
	if (query.error) {
		return (
			<p role="alert" className="m-0 text-sm text-danger">
				図のデータを読み込めませんでした。
			</p>
		);
	}

	const data = query.data;
	const available = Object.keys(data.series);
	const shown = selectable
		? (picked ?? initialSeriesNames(available, selectable.defaults))
		: (names?.filter((name) => available.includes(name)) ?? available);
	const series = chartSeries(data, shown, nameOf);

	function toggle(name: string) {
		const next = shown.includes(name)
			? shown.filter((item) => item !== name)
			: available.filter((item) => item === name || shown.includes(item));
		setPicked(next);
	}

	return (
		<div className="flex flex-col gap-2">
			<LineChart
				series={series}
				unit={unit ?? data.unit}
				yDomain={yDomain}
				duration={clock.duration > 0 ? clock.duration : undefined}
				currentTime={clock.time}
				onSeek={clock.seek}
				ariaLabel={ariaLabel}
			/>
			{selectable ? (
				<fieldset className="m-0 flex flex-wrap gap-x-4 gap-y-1 border-0 p-0">
					<legend className="mb-1 text-xs text-muted-strong">
						表示する項目
					</legend>
					{available.map((name) => (
						<label key={name} className="flex items-center gap-1 text-sm">
							<input
								type="checkbox"
								checked={shown.includes(name)}
								onChange={() => toggle(name)}
							/>
							{nameOf(name)}
						</label>
					))}
				</fieldset>
			) : null}
		</div>
	);
}
