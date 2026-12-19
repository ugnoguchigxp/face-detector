import type { Artifact } from "@shared/schemas/stage-result.schema";
import { artifactUrl, useArtifactText } from "../../data";
import { CopyButton } from "./copy-button";
import { PanelSection } from "./panel-section";
import { fileNameOf } from "./view-model";

export const USAGE_STEPS = [
	"web-blender（Forma Studio）を起動し、モデルを開きます。",
	"`bun run wb scene` で、現在の原稿と版の番号を確認します。",
	"ダウンロードした説明書と計測結果を渡し、寸法に合わせて原稿を編集します（LLM に依頼する場合は、説明書をそのまま渡せます）。",
	"`bun run wb propose <原稿> --base <版>` で候補を作り、確認して採用します。",
	"`bun run wb export <出力先> --revision <版>` で GLB を取り出します。",
] as const;

export const EXPORT_NOTE =
	"このアプリは顔パーツの分析までを行います。3D モデルの作成と表示は web-blender で行います。";

type Download = { id: string; label: string; artifact: Artifact | null };

function BriefView({ jobId, artifact }: { jobId: string; artifact: Artifact }) {
	const brief = useArtifactText(jobId, "faceparts", artifact.path);
	if (brief.isPending)
		return <p className="m-0 text-sm text-muted">説明書を読み込み中…</p>;
	if (brief.error || brief.data === undefined) {
		return (
			<p role="alert" className="m-0 text-sm text-danger">
				説明書を読み込めませんでした。
			</p>
		);
	}
	return (
		<div className="flex flex-col gap-2">
			<CopyButton text={brief.data} label="説明書をコピー" />
			<pre
				data-testid="brief-text"
				className="m-0 max-h-96 overflow-auto whitespace-pre-wrap rounded-control border border-border bg-page p-3 font-mono text-xs"
			>
				{brief.data}
			</pre>
		</div>
	);
}

/** ダウンロード、説明書の表示、web-blender での使い方。 */
export function ExportPanel({
	jobId,
	spec,
	brief,
	front,
	side,
}: {
	jobId: string;
	spec: Artifact | null;
	brief: Artifact | null;
	front: Artifact | null;
	side: Artifact | null;
}) {
	const downloads: Download[] = [
		{ id: "spec", label: "計測結果（spec.json）", artifact: spec },
		{
			id: "brief",
			label: "モデリング用の説明書（modeling-brief.md）",
			artifact: brief,
		},
		{ id: "front", label: "正面の参照画像", artifact: front },
		{ id: "side", label: "横の参照画像", artifact: side },
	];
	return (
		<PanelSection label="書き出し">
			<ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
				{downloads.map(({ id, label, artifact }) =>
					artifact ? (
						<li key={id}>
							<a
								href={artifactUrl(jobId, "faceparts", artifact.path)}
								download={fileNameOf(artifact.path)}
								data-download={id}
							>
								{label}をダウンロード
							</a>
						</li>
					) : null,
				)}
			</ul>
			{brief ? <BriefView jobId={jobId} artifact={brief} /> : null}
			<div className="flex flex-col gap-1">
				<h4 className="m-0 text-sm font-medium text-ink">
					web-blender での使い方
				</h4>
				<ol className="m-0 list-decimal pl-5 text-sm">
					{USAGE_STEPS.map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
			</div>
			<p className="m-0 text-sm text-muted-strong">{EXPORT_NOTE}</p>
		</PanelSection>
	);
}
