import {
	type Timeseries,
	timeseriesSchema,
} from "@shared/schemas/stage-result.schema";
import type { StageName } from "@shared/schemas/stages";
import type { ReactNode } from "react";
import { useArtifactJson } from "../../data";

type Props = {
	jobId: string;
	stage: StageName;
	/** 成果物の path。無ければ取得しない。 */
	path: string | null | undefined;
	children: (data: Timeseries) => ReactNode;
};

/** 時系列の成果物を取得し、読み込み中・失敗・成功を分けて描く。 */
export function TimeseriesBlock({ jobId, stage, path, children }: Props) {
	const query = useArtifactJson(jobId, stage, path, timeseriesSchema);
	if (!path) {
		return <p className="m-0 text-sm text-muted">図のデータがありません。</p>;
	}
	if (query.isPending) {
		return <p className="m-0 text-sm text-muted">図を読み込み中…</p>;
	}
	if (query.error || !query.data) {
		return (
			<p role="alert" className="m-0 text-sm text-danger">
				図のデータを読み込めませんでした。
			</p>
		);
	}
	return <>{children(query.data)}</>;
}

/** 時系列から1本の系列を取り出す（無ければ null）。 */
export function lineOf(
	data: Timeseries,
	key: string,
	name: string,
): { name: string; t: number[]; y: (number | null)[] } | null {
	const y = data.series[key];
	return y ? { name, t: data.t, y } : null;
}
