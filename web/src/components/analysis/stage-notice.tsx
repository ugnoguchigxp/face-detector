import { reasonText } from "./reason-text";
import type { StageNoticeProps } from "./types";

const BOX = "rounded-control border p-3 text-sm";

/** 段階が未実行・スキップ・失敗のときの案内。`ok` のときは何も出さない。 */
export function StageNotice({ result, stageLabel }: StageNoticeProps) {
	if (result === null) {
		return (
			<div
				role="status"
				className={`${BOX} border-border bg-page text-muted-strong`}
			>
				<p className="m-0 font-medium">{stageLabel}: 未実行</p>
				<p className="m-0">この段階はまだ実行されていません。</p>
			</div>
		);
	}
	if (result.status === "ok") return null;
	const failed = result.status === "failed";
	return (
		<div
			role={failed ? "alert" : "status"}
			className={`${BOX} ${failed ? "border-red-300 bg-red-50 text-danger" : "border-amber-300 bg-amber-50 text-amber-900"}`}
		>
			<p className="m-0 font-medium">
				{stageLabel}: {failed ? "完了しませんでした" : "実行しませんでした"}
			</p>
			<p className="m-0">{reasonText(result.reason)}</p>
			{result.message ? <p className="m-0">詳細: {result.message}</p> : null}
		</div>
	);
}
