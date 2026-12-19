import { readFileSync } from "node:fs";
import path from "node:path";
import {
	type FacePartsSpec,
	facePartsSpecSchema,
} from "@shared/schemas/faceparts.schema";
import {
	type StageResult,
	stageResultSchema,
} from "@shared/schemas/stage-result.schema";

// 試験用: fixtures/job-synthetic の顔パーツの見本を読む。

// 試験はリポジトリの直下から実行する。
const DIR = path.resolve(
	process.cwd(),
	"fixtures/job-synthetic/stages/faceparts",
);

function read(name: string): string {
	return readFileSync(path.join(DIR, name), "utf8");
}

export const specText = read("spec.json");
export const briefText = read("modeling-brief.md");
export const sampleSpec: FacePartsSpec = facePartsSpecSchema.parse(
	JSON.parse(specText),
);
export const sampleResult: StageResult = stageResultSchema.parse(
	JSON.parse(read("result.json")),
);

/** 見本の spec を複製して書き換える。 */
export function modifiedSpec(
	change: (spec: FacePartsSpec) => void,
): FacePartsSpec {
	const copy: FacePartsSpec = structuredClone(sampleSpec);
	change(copy);
	return copy;
}
