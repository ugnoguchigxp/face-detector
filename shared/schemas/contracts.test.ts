import { describe, expect, it } from "vitest";
import { CONSENT_POLICY } from "../consent-policy";
import {
	consentGrantInputSchema,
	consentPolicySchema,
	normalizeScopes,
	SCOPES,
} from "./consent.schema";
import {
	FACEPARTS_COORDINATE_SYSTEM,
	facePartsSpecSchema,
	KEYPOINT_NAMES,
} from "./faceparts.schema";
import { createJobInputSchema, manifestSchema } from "./job.schema";
import { prepareMetaSchema, qualitySchema } from "./prepare.schema";
import { reportSchema } from "./report.schema";
import {
	findArtifact,
	findMetric,
	segmentsOf,
	stageStatus,
} from "./result-select";
import {
	artifactPathSchema,
	type StageResult,
	stageResultSchema,
	timeseriesSchema,
} from "./stage-result.schema";
import {
	missingScopes,
	planStages,
	STAGE_DEFINITIONS,
	STAGES,
	stageCommand,
} from "./stages";
import { videoDetailResponseSchema } from "./video.schema";

function result(partial: Partial<StageResult>): StageResult {
	return stageResultSchema.parse({
		schemaVersion: 1,
		stage: "vitals",
		status: "ok",
		reason: null,
		message: null,
		startedAt: "2026-12-16T00:00:00.000Z",
		finishedAt: "2026-12-16T00:00:01.000Z",
		models: [],
		metrics: [],
		segments: [],
		artifacts: [],
		...partial,
	});
}

describe("consent", () => {
	it("normalizes scopes into the canonical order without duplicates", () => {
		expect(normalizeScopes(["speech", "vitals", "speech"])).toEqual([
			"vitals",
			"speech",
		]);
	});

	it("requires the owner attestation and at least one scope", () => {
		const base = { policyVersion: "v", method: "self" };
		expect(
			consentGrantInputSchema.safeParse({
				...base,
				scopes: ["vitals"],
				attestedByOwner: true,
			}).success,
		).toBe(true);
		expect(
			consentGrantInputSchema.safeParse({
				...base,
				scopes: ["vitals"],
				attestedByOwner: false,
			}).success,
		).toBe(false);
		expect(
			consentGrantInputSchema.safeParse({
				...base,
				scopes: [],
				attestedByOwner: true,
			}).success,
		).toBe(false);
	});

	it("describes every scope exactly once in the policy", () => {
		expect(consentPolicySchema.parse(CONSENT_POLICY)).toEqual(CONSENT_POLICY);
		expect(CONSENT_POLICY.scopes.map((item) => item.scope)).toEqual([
			...SCOPES,
		]);
		const external = CONSENT_POLICY.scopes.find(
			(item) => item.scope === "external_api",
		);
		expect(external?.grantable).toBe(false);
		const ethnicity = CONSENT_POLICY.scopes.find(
			(item) => item.scope === "ethnicity",
		);
		expect(ethnicity?.requires).toEqual(["appearance"]);
	});
});

describe("stages", () => {
	it("plans nothing without an analysis scope", () => {
		expect(planStages([])).toEqual([]);
		expect(planStages(["external_api"])).toEqual([]);
	});

	it("plans only the stages whose scopes are all granted", () => {
		expect(planStages(["vitals"])).toEqual(["prepare", "vitals", "report"]);
		expect(planStages(["speech"])).toEqual([
			"prepare",
			"speech",
			"lipsync",
			"report",
		]);
		expect(planStages(["speech", "expression"])).toEqual([
			"prepare",
			"speech",
			"expression",
			"voice",
			"lipsync",
			"report",
		]);
	});

	it("never plans the ethnicity stage without both scopes", () => {
		expect(planStages(["appearance"])).not.toContain("ethnicity");
		expect(planStages(["ethnicity"])).not.toContain("ethnicity");
		expect(planStages(["appearance", "ethnicity"])).toContain("ethnicity");
	});

	it("plans every stage in execution order when all scopes are granted", () => {
		expect(planStages([...SCOPES])).toEqual([...STAGES]);
	});

	it("reports the scopes a stage is missing", () => {
		expect(missingScopes("voice", ["speech"])).toEqual(["expression"]);
		expect(missingScopes("prepare", [])).toEqual([]);
	});

	it("only depends on earlier stages", () => {
		for (const [index, stage] of STAGES.entries()) {
			const definition = STAGE_DEFINITIONS[stage];
			for (const dependency of [
				...definition.dependsOn,
				...definition.optional,
			]) {
				expect(STAGES.indexOf(dependency)).toBeLessThan(index);
			}
			expect(definition.timeoutSec).toBeGreaterThan(0);
		}
	});

	it("builds the stage command as an argument list", () => {
		expect(stageCommand("vitals", "/data/job dir")).toEqual([
			"uv",
			"run",
			"--project",
			"workers/stages/vitals",
			"python",
			"-m",
			"fd_vitals",
			"--job-dir",
			"/data/job dir",
		]);
	});
});

describe("stage result", () => {
	it("rejects artifact paths that leave the stage directory", () => {
		expect(artifactPathSchema.safeParse("debug/roi.jpg").success).toBe(true);
		for (const bad of [
			"/etc/passwd",
			"../x",
			"a/../b",
			"a//b",
			"./a",
			"a/./b",
			"a\\b",
			"",
		]) {
			expect(artifactPathSchema.safeParse(bad).success).toBe(false);
		}
	});

	it("ties metrics, segments, and artifacts to their stage and registry", () => {
		const base = {
			schemaVersion: 1,
			stage: "vitals",
			status: "ok",
			reason: null,
			message: null,
			startedAt: "2026-12-16T00:00:00.000Z",
			finishedAt: "2026-12-16T00:00:01.000Z",
			models: [],
			metrics: [],
			segments: [],
			artifacts: [],
		};
		const metric = (key: string, unit: string) => ({
			key,
			value: 1,
			unit,
			confidence: null,
			window: null,
			method: "x",
			quality: { usableRatio: null, notes: [] },
			detail: {},
		});
		const artifact = (
			name: string,
			kind: string,
			mediaType = "image/jpeg",
		) => ({
			kind,
			name,
			path: "a.jpg",
			mediaType,
			description: "x",
		});
		const segment = (kind: string) => ({
			kind,
			t0: 0,
			t1: 1,
			label: "x",
			confidence: null,
			data: {},
		});
		const accepts = (patch: object) =>
			stageResultSchema.safeParse({ ...base, ...patch }).success;
		expect(
			accepts({
				metrics: [metric("vitals.heart_rate", "bpm")],
				artifacts: [artifact("vitals.roi_overlay", "image")],
			}),
		).toBe(true);
		expect(
			accepts({
				stage: "speech",
				metrics: [metric("speech.speech_rate", "chars_per_min")],
				segments: [segment("speech.word")],
			}),
		).toBe(true);
		expect(
			accepts({
				stage: "faceparts",
				artifacts: [
					artifact("faceparts.brief", "text", "text/markdown; charset=utf-8"),
				],
			}),
		).toBe(true);
		for (const bad of [
			{ metrics: [metric("vitals.heart_rate", "ms")] },
			{ metrics: [metric("speech.word_count", "count")] },
			{ segments: [segment("speech.word")] },
			{ artifacts: [artifact("faceparts.overlay", "image")] },
			{ artifacts: [artifact("vitals.roi_overlay", "json")] },
			{
				artifacts: [
					artifact("vitals.roi_overlay", "image", "image/jpeg\nX: 1"),
				],
			},
			{ reason: "crashed" },
			{ status: "failed" },
			{ status: "skipped", reason: null },
		]) {
			expect(accepts(bad), JSON.stringify(bad)).toBe(false);
		}
		expect(accepts({ status: "skipped", reason: "no_face" })).toBe(true);
		expect(createJobInputSchema.safeParse({ scopes: [] }).success).toBe(false);
		expect(createJobInputSchema.safeParse({}).success).toBe(true);
	});

	it("rejects unregistered metric keys", () => {
		const parsed = stageResultSchema.safeParse({
			...result({}),
			metrics: [
				{
					key: "vitals.blood_pressure",
					value: 120,
					unit: "bpm",
					confidence: 1,
					window: null,
					method: "x",
					quality: { usableRatio: null, notes: [] },
					detail: {},
				},
			],
		});
		expect(parsed.success).toBe(false);
	});

	it("selects metrics, segments, artifacts, and stages", () => {
		const vitals = result({
			metrics: [
				{
					key: "vitals.heart_rate",
					value: 72,
					unit: "bpm",
					confidence: 0.8,
					window: { t0: 0, t1: 20 },
					method: "pos+welch",
					quality: { usableRatio: 0.9, notes: [] },
					detail: {},
				},
			],
			artifacts: [
				{
					kind: "timeseries",
					name: "vitals.pulse_wave",
					path: "pulse.json",
					mediaType: "application/json",
					description: "脈波",
				},
			],
		});
		const speech = result({
			stage: "speech",
			segments: [
				{
					kind: "speech.utterance",
					t0: 5,
					t1: 6,
					label: "b",
					confidence: null,
					data: {},
				},
				{
					kind: "speech.utterance",
					t0: 1,
					t1: 2,
					label: "a",
					confidence: null,
					data: {},
				},
				{
					kind: "speech.word",
					t0: 1,
					t1: 1.2,
					label: "a",
					confidence: 0.9,
					data: {},
				},
			],
		});
		const results = [vitals, speech];
		expect(findMetric(results, "vitals.heart_rate")?.value).toBe(72);
		expect(findMetric(results, "vitals.resp_rate")).toBeNull();
		expect(
			segmentsOf(results, "speech.utterance").map((item) => item.label),
		).toEqual(["a", "b"]);
		expect(findArtifact(results, "vitals.pulse_wave")).toEqual({
			stage: "vitals",
			artifact: vitals.artifacts[0],
		});
		expect(findArtifact(results, "report.report")).toBeNull();
		expect(stageStatus(results, "speech")).toBe(speech);
		expect(stageStatus(results, "report")).toBeNull();
	});

	it("accepts time series with gaps", () => {
		expect(
			timeseriesSchema.safeParse({
				version: 1,
				name: "vitals.pulse_wave",
				unit: "a.u.",
				t: [0, 0.1],
				series: { pulse: [0.1, null] },
			}).success,
		).toBe(true);
	});
});

describe("other contracts", () => {
	it("validates the manifest and job input", () => {
		expect(createJobInputSchema.parse({})).toEqual({});
		expect(
			manifestSchema.safeParse({
				version: 1,
				jobId: "j",
				videoId: "v",
				videoPath: "/d/v/source.mp4",
				jobDir: "/d/v/jobs/j",
				dataDir: "/d",
				modelsDir: "/d/models",
				scopes: ["vitals"],
				stages: ["prepare", "vitals", "report"],
				subjectHint: null,
				language: "auto",
			}).success,
		).toBe(true);
	});

	it("validates prepare outputs, reports, and video responses", () => {
		expect(
			prepareMetaSchema.safeParse({
				version: 1,
				durationSec: 2,
				frameCount: 60,
				fps: 30,
				width: 320,
				height: 240,
				hasAudio: true,
				videoCodec: "h264",
				bitrateKbps: null,
				subjectPresentRatio: 0,
				faceCountMax: 0,
			}).success,
		).toBe(true);
		expect(
			qualitySchema.safeParse({
				version: 1,
				segments: [
					{
						t0: 0,
						t1: 1,
						usable: false,
						eyeDistancePx: null,
						brightness: null,
						motion: null,
						reasons: ["no_face"],
					},
				],
			}).success,
		).toBe(true);
		expect(
			reportSchema.safeParse({
				version: 1,
				generatedAt: "2026-12-16T00:00:00.000Z",
				findings: [
					{
						id: "x",
						title: "t",
						statement: "s",
						confidence: 0.5,
						evidence: [],
					},
				],
				scene: null,
				narrative: null,
				disclaimer: "d",
			}).success,
		).toBe(false);
		expect(
			videoDetailResponseSchema.safeParse({ video: {}, consent: null }).success,
		).toBe(false);
	});

	it("requires every named keypoint in the face parts spec", () => {
		const measure = { value: 1, unit: "mm", confidence: 0.9, sd: 0.1 };
		const eye = {
			width: measure,
			openHeight: measure,
			tiltDeg: measure,
			irisVisibleRatio: measure,
		};
		const brow = {
			length: measure,
			archHeight: measure,
			tiltDeg: measure,
			toEyeDistance: measure,
		};
		const spec = {
			version: 1,
			coordinateSystem: FACEPARTS_COORDINATE_SYSTEM,
			scale: {
				method: "iris_diameter",
				irisDiameterMm: 11.7,
				mmPerPixel: 0.5,
				confidence: 0.9,
			},
			frames: { used: 30, yawRangeDeg: [-5, 5], pitchRangeDeg: [-3, 3] },
			keypoints: Object.fromEntries(
				KEYPOINT_NAMES.map((name) => [name, [0, 0, 0]]),
			),
			face: {
				height: measure,
				width: measure,
				jawWidth: measure,
				chinWidth: measure,
				widthToHeight: measure,
				thirds: { upper: measure, middle: measure, lower: measure },
				shape: "oval",
			},
			eyes: {
				interpupillary: measure,
				innerDistance: measure,
				outerDistance: measure,
				left: eye,
				right: eye,
			},
			brows: { left: brow, right: brow },
			nose: {
				length: measure,
				width: measure,
				bridgeWidth: measure,
				tipProjection: measure,
			},
			mouth: {
				width: measure,
				upperLipHeight: measure,
				lowerLipHeight: measure,
				philtrum: measure,
				cornerTiltDeg: measure,
			},
			jaw: { angleDeg: measure, chinHeight: measure, chinProjection: measure },
			asymmetry: {
				eyeHeightDiff: measure,
				browHeightDiff: measure,
				mouthCornerDiff: measure,
				noseDeviation: measure,
			},
			colors: { skin: "#c8a080", hair: null, iris: null, lip: null },
			notes: [],
		};
		expect(facePartsSpecSchema.safeParse(spec).success).toBe(true);
		const { pupil_l: _removed, ...missing } = spec.keypoints;
		expect(
			facePartsSpecSchema.safeParse({ ...spec, keypoints: missing }).success,
		).toBe(false);
	});
});
