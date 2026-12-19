import type { Scope } from "@shared/schemas/consent.schema";
import { stageStatus } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import { STAGE_DEFINITIONS, type StageName } from "@shared/schemas/stages";
import { type ReactNode, useId, useState } from "react";
import { StageNotice } from "../../components/analysis";
import { OUT_OF_SCOPE_TEXT } from "./view-model";

export const SECTION_CLASS =
	"flex flex-col gap-3 rounded-control border border-border bg-surface p-4";

/** 同意項目がすべてジョブの対象に含まれているか。必要な項目は段階の定義から引く。 */
export function stageInScope(stage: StageName, scopes: readonly Scope[]) {
	return STAGE_DEFINITIONS[stage].requires.every((scope) =>
		scopes.includes(scope),
	);
}

type SectionFrameProps = {
	title: string;
	stage: StageName;
	results: StageResult[];
	scopes: readonly Scope[];
	children: (result: StageResult) => ReactNode;
};

/**
 * セクションの枠。同意していない項目は案内だけ、段階が `ok` でなければ `StageNotice` だけを出す。
 * 空のカードや 0 は出さない。
 */
export function SectionFrame({
	title,
	stage,
	results,
	scopes,
	children,
}: SectionFrameProps) {
	const headingId = useId();
	const result = stageStatus(results, stage);
	let body: ReactNode;
	if (!stageInScope(stage, scopes)) {
		body = <p className="m-0 text-sm text-muted-strong">{OUT_OF_SCOPE_TEXT}</p>;
	} else if (result?.status === "ok") {
		body = children(result);
	} else {
		body = (
			<StageNotice
				result={result}
				stageLabel={STAGE_DEFINITIONS[stage].label}
			/>
		);
	}
	return (
		<section aria-labelledby={headingId} className={SECTION_CLASS}>
			<h2 id={headingId} className="m-0 text-lg font-semibold text-ink">
				{title}
			</h2>
			{body}
		</section>
	);
}

/** 折りたたみ。閉じている間は中身を描かない（図のデータや画像を取得しない）。 */
export function Disclosure({
	summary,
	children,
}: {
	summary: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const panelId = useId();
	return (
		<div className="flex flex-col gap-2">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => setOpen((value) => !value)}
				className="self-start rounded-control border border-border-strong bg-surface px-3 py-1 text-sm text-ink hover:bg-page"
			>
				<span aria-hidden="true">{open ? "▾ " : "▸ "}</span>
				{summary}
			</button>
			{open ? <div id={panelId}>{children}</div> : null}
		</div>
	);
}

/** 確認用画像。`alt` を付ける。 */
export function ArtifactImage({ src, alt }: { src: string; alt: string }) {
	return (
		<img
			src={src}
			alt={alt}
			loading="lazy"
			className="max-h-96 max-w-full rounded-control border border-border"
		/>
	);
}
