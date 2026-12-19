import type { Artifact } from "@shared/schemas/stage-result.schema";
import { artifactUrl } from "../../data";
import { PanelSection } from "./panel-section";

type ImageItem = {
	id: string;
	artifact: Artifact | null;
	alt: string;
	caption: string;
};

/** 計測の確認用画像と、正面・横の参照画像。画像は本人の顔なので、外へ送る機能は付けない。 */
export function ReferenceImages({
	jobId,
	overlay,
	front,
	side,
}: {
	jobId: string;
	overlay: Artifact | null;
	front: Artifact | null;
	side: Artifact | null;
}) {
	const items: ImageItem[] = [
		{
			id: "overlay",
			artifact: overlay,
			alt: "計測した線と点を重ねた確認用画像",
			caption: "計測の確認用画像",
		},
		{
			id: "front",
			artifact: front,
			alt: "正面の参照画像",
			caption: "正面の参照画像",
		},
		{
			id: "side",
			artifact: side,
			alt: "横の参照画像",
			caption: "横の参照画像",
		},
	];
	const shown = items.filter((item) => item.artifact !== null);
	return (
		<PanelSection label="画像">
			{shown.length === 0 ? (
				<p className="m-0 text-sm text-muted-strong">
					表示できる画像がありません。
				</p>
			) : (
				<ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
					{shown.map(({ id, artifact, alt, caption }) => (
						<li key={id} data-image={id} className="flex flex-col gap-1">
							<img
								src={artifactUrl(
									jobId,
									"faceparts",
									(artifact as Artifact).path,
								)}
								alt={alt}
								className="w-full rounded-control border border-border"
							/>
							<span className="text-xs text-muted-strong">{caption}</span>
						</li>
					))}
				</ul>
			)}
		</PanelSection>
	);
}
