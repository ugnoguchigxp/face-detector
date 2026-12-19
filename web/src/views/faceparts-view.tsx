import { facePartsSpecSchema } from "@shared/schemas/faceparts.schema";
import { findMetric, stageStatus } from "@shared/schemas/result-select";
import { StageNotice } from "../components/analysis";
import {
	ApiResponseFormatError,
	useArtifactJson,
	useJobQuery,
	useResultsQuery,
} from "../data";
import { ColorSection } from "../domains/faceparts/color-section";
import { ExportPanel } from "../domains/faceparts/export-panel";
import { FaceDiagram } from "../domains/faceparts/face-diagram";
import { KeypointTable } from "../domains/faceparts/keypoint-table";
import {
	CAPTURE_GUIDE,
	FIXED_NOTICE,
	SCOPE_MISSING_TEXT,
} from "../domains/faceparts/labels";
import { PartTable } from "../domains/faceparts/part-table";
import { ReferenceImages } from "../domains/faceparts/reference-images";
import { SummarySection } from "../domains/faceparts/summary-section";
import { pickArtifacts } from "../domains/faceparts/view-model";

function Frame({
	jobId,
	children,
}: {
	jobId: string;
	children: React.ReactNode;
}) {
	return (
		<section
			aria-label="顔パーツ"
			data-job-id={jobId}
			className="flex flex-col gap-4"
		>
			<h2>顔パーツ</h2>
			{children}
		</section>
	);
}

/** 顔パーツの詳細分析（計測値、参照画像、ダウンロード）。3D の表示は行わない。 */
export function FacePartsView({ jobId }: { jobId: string }) {
	const jobQuery = useJobQuery(jobId);
	const resultsQuery = useResultsQuery(jobId);

	const job = jobQuery.data;
	const results = resultsQuery.data;
	const scopeIncluded = job?.scopes.includes("faceparts") ?? false;
	const stage = results ? stageStatus(results, "faceparts") : null;
	const artifacts = pickArtifacts(results ?? []);
	const stageOk = stage?.status === "ok";

	// 段階が ok のときだけ、計測結果を取得する。
	const specQuery = useArtifactJson(
		jobId,
		"faceparts",
		artifacts.spec?.path,
		facePartsSpecSchema,
		{ enabled: scopeIncluded && stageOk },
	);

	if (jobQuery.isPending || resultsQuery.isPending) {
		return (
			<Frame jobId={jobId}>
				<p className="muted">読み込み中…</p>
			</Frame>
		);
	}
	if (jobQuery.error || resultsQuery.error || !job || !results) {
		return (
			<Frame jobId={jobId}>
				<p role="alert">顔パーツの結果を読み込めませんでした。</p>
			</Frame>
		);
	}
	if (!scopeIncluded) {
		return (
			<Frame jobId={jobId}>
				<p role="status">{SCOPE_MISSING_TEXT}</p>
			</Frame>
		);
	}
	if (!stageOk) {
		return (
			<Frame jobId={jobId}>
				<StageNotice result={stage} stageLabel="顔パーツの詳細分析" />
				<p className="m-0 text-sm">{CAPTURE_GUIDE}</p>
			</Frame>
		);
	}
	if (!artifacts.spec) {
		return (
			<Frame jobId={jobId}>
				<p role="alert">計測結果のファイルが見つかりませんでした。</p>
			</Frame>
		);
	}
	if (specQuery.isPending) {
		return (
			<Frame jobId={jobId}>
				<p className="muted">計測結果を読み込み中…</p>
			</Frame>
		);
	}
	if (specQuery.error || !specQuery.data) {
		return (
			<Frame jobId={jobId}>
				<p role="alert">
					{specQuery.error instanceof ApiResponseFormatError
						? "計測結果の形式が正しくないため、表示できません。"
						: "計測結果を読み込めませんでした。時間をおいて、もう一度お試しください。"}
				</p>
			</Frame>
		);
	}

	const spec = specQuery.data;
	return (
		<Frame jobId={jobId}>
			<p className="m-0 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
				{FIXED_NOTICE}
			</p>
			<SummarySection
				spec={spec}
				shapeConfidence={
					findMetric(results, "faceparts.face_shape")?.confidence ?? null
				}
			/>
			<FaceDiagram spec={spec} />
			<PartTable spec={spec} />
			<ColorSection colors={spec.colors} />
			<KeypointTable spec={spec} />
			<ReferenceImages
				jobId={jobId}
				overlay={artifacts.overlay}
				front={artifacts.front}
				side={artifacts.side}
			/>
			<ExportPanel
				jobId={jobId}
				spec={artifacts.spec}
				brief={artifacts.brief}
				front={artifacts.front}
				side={artifacts.side}
			/>
		</Frame>
	);
}
