import { z } from "zod";
import type { Scope } from "./consent.schema";

// 解析段階（契約 §3）。並び順が実行順。
export const STAGES = [
	"prepare",
	"speech",
	"vitals",
	"appearance",
	"ethnicity",
	"expression",
	"voice",
	"lipsync",
	"faceparts",
	"report",
] as const;
export const stageNameSchema = z.enum(STAGES);
export type StageName = z.infer<typeof stageNameSchema>;

export type StageDefinition = {
	/** この段階を動かすのに必要な同意項目（すべて必要）。 */
	requires: readonly Scope[];
	/** 必須の入力。ok でなければ起動しない。 */
	dependsOn: readonly StageName[];
	/** あれば使う入力。無くても動く。 */
	optional: readonly StageName[];
	timeoutSec: number;
	label: string;
};

export const STAGE_DEFINITIONS: Record<StageName, StageDefinition> = {
	prepare: {
		requires: [],
		dependsOn: [],
		optional: [],
		timeoutSec: 1800,
		label: "前処理（顔の追跡・音声の分離）",
	},
	speech: {
		requires: ["speech"],
		dependsOn: ["prepare"],
		optional: [],
		timeoutSec: 1800,
		label: "音声認識",
	},
	vitals: {
		requires: ["vitals"],
		dependsOn: ["prepare"],
		optional: [],
		timeoutSec: 900,
		label: "健康指標",
	},
	appearance: {
		requires: ["appearance"],
		dependsOn: ["prepare"],
		optional: [],
		timeoutSec: 600,
		label: "外見",
	},
	ethnicity: {
		requires: ["appearance", "ethnicity"],
		dependsOn: ["prepare"],
		optional: [],
		timeoutSec: 600,
		label: "人種の推定",
	},
	expression: {
		requires: ["expression"],
		dependsOn: ["prepare"],
		optional: [],
		timeoutSec: 900,
		label: "表情",
	},
	voice: {
		requires: ["speech", "expression"],
		dependsOn: ["prepare"],
		optional: ["speech"],
		timeoutSec: 900,
		label: "声の調子",
	},
	lipsync: {
		requires: ["speech"],
		dependsOn: ["prepare"],
		optional: ["speech"],
		timeoutSec: 1800,
		label: "口の動きと読唇",
	},
	faceparts: {
		requires: ["faceparts"],
		dependsOn: ["prepare"],
		optional: ["appearance"],
		timeoutSec: 900,
		label: "顔パーツの詳細分析",
	},
	report: {
		requires: [],
		dependsOn: ["prepare"],
		optional: [
			"speech",
			"vitals",
			"appearance",
			"expression",
			"voice",
			"lipsync",
		],
		timeoutSec: 1800,
		label: "所見レポート",
	},
};

/** 解析の対象になる同意項目（external_api は解析を起動しない）。 */
const ANALYSIS_SCOPES: readonly Scope[] = [
	"vitals",
	"appearance",
	"ethnicity",
	"expression",
	"speech",
	"faceparts",
];

/** 同意項目から、実行する段階を実行順で返す。API もランナーもこの関数だけを使う。 */
export function planStages(scopes: readonly Scope[]): StageName[] {
	const granted = new Set(scopes);
	if (!ANALYSIS_SCOPES.some((scope) => granted.has(scope))) return [];
	return STAGES.filter((stage) =>
		STAGE_DEFINITIONS[stage].requires.every((scope) => granted.has(scope)),
	);
}

/** 段階に必要な同意項目のうち、足りないものを返す。 */
export function missingScopes(
	stage: StageName,
	scopes: readonly Scope[],
): Scope[] {
	const granted = new Set(scopes);
	return STAGE_DEFINITIONS[stage].requires.filter(
		(scope) => !granted.has(scope),
	);
}

/** 段階を起動するコマンド（作業ディレクトリはリポジトリの直下）。 */
export function stageCommand(stage: StageName, jobDir: string): string[] {
	return [
		"uv",
		"run",
		"--project",
		`workers/stages/${stage}`,
		"python",
		"-m",
		`fd_${stage}`,
		"--job-dir",
		jobDir,
	];
}
