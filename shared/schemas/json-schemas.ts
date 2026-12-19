import { z } from "zod";
import { CONSENT_POLICY } from "../consent-policy";
import { SCOPES } from "./consent.schema";
import { facePartsSpecSchema, KEYPOINT_NAMES } from "./faceparts.schema";
import { manifestSchema } from "./job.schema";
import {
	keyframesSchema,
	prepareMetaSchema,
	qualitySchema,
} from "./prepare.schema";
import { reportSchema } from "./report.schema";
import {
	ARTIFACT_KIND_BY_NAME,
	ARTIFACT_KINDS,
	ARTIFACT_NAMES,
	METRIC_KEYS,
	METRIC_UNITS,
	REASON_CODES,
	SEGMENT_KINDS,
	stageResultSchema,
	timeseriesSchema,
	UNITS,
} from "./stage-result.schema";
import { STAGE_DEFINITIONS, STAGES } from "./stages";

// Python 側（fd_common）が読むファイルの中身。`bun scripts/gen-schemas.ts` が shared/generated/ に書き出す。
// TypeScript の契約を変えたら必ず再生成する（差分があると試験が落ちる）。
export function buildGeneratedFiles(): Record<string, unknown> {
	const jsonSchema = (schema: z.ZodType) =>
		z.toJSONSchema(schema, { target: "draft-2020-12" });
	return {
		"stage-result.schema.json": jsonSchema(stageResultSchema),
		"manifest.schema.json": jsonSchema(manifestSchema),
		"prepare-meta.schema.json": jsonSchema(prepareMetaSchema),
		"quality.schema.json": jsonSchema(qualitySchema),
		"keyframes.schema.json": jsonSchema(keyframesSchema),
		"timeseries.schema.json": jsonSchema(timeseriesSchema),
		"report.schema.json": jsonSchema(reportSchema),
		"faceparts.schema.json": jsonSchema(facePartsSpecSchema),
		"contract.json": {
			policyVersion: CONSENT_POLICY.version,
			scopes: SCOPES,
			stages: STAGES,
			stageDefinitions: STAGE_DEFINITIONS,
			reasonCodes: REASON_CODES,
			metricKeys: METRIC_KEYS,
			units: UNITS,
			metricUnits: METRIC_UNITS,
			segmentKinds: SEGMENT_KINDS,
			artifactKinds: ARTIFACT_KINDS,
			artifactNames: ARTIFACT_NAMES,
			artifactKindByName: ARTIFACT_KIND_BY_NAME,
			keypointNames: KEYPOINT_NAMES,
		},
	};
}

export function serializeGeneratedFile(value: unknown): string {
	return `${JSON.stringify(value, null, "\t")}\n`;
}
