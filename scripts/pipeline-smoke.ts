// サーバーを起動せずに、API → ランナー → 解析段階（Python）を1本つないで動かす確認:
//   bun scripts/pipeline-smoke.ts                       合成の動画（顔なし）で、つながりだけを確かめる
//   bun scripts/pipeline-smoke.ts --synthetic           合成の前処理出力（fixtures/job-synthetic）を使い、後段の全段階を動かす
//   bun scripts/pipeline-smoke.ts --reject-vitals       合成の健康指標で成果物の欠落を再現し、所見から除外されることを確認
//   bun scripts/pipeline-smoke.ts <動画> --consented --single-speaker    本人が了承した動画で、全段階を動かす
// DB はメモリ上、データは一時ディレクトリ（終了時に消す。--keep で残す）。data/ の DB には触れない。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { AuthService } from "../api/modules/auth/auth.service";
import {
	createTestDb,
	insertTestUser,
	TEST_OWNER_ID,
} from "../api/test/test-db";
import { createTestEnv } from "../api/test/test-env";
import { CONSENT_POLICY } from "../shared/consent-policy";
import type { Scope } from "../shared/schemas/consent.schema";
import { facePartsSpecSchema } from "../shared/schemas/faceparts.schema";
import { reportSchema } from "../shared/schemas/report.schema";
import { stageCommand } from "../shared/schemas/stages";
import { createApiClient } from "../workers/runner/api-client";
import { createJobRunner } from "../workers/runner/job";
import { repoRoot } from "./wp-lib";

const MEDIA_TYPES: Record<string, string> = {
	".mp4": "video/mp4",
	".mov": "video/quicktime",
	".webm": "video/webm",
};

const args = process.argv.slice(2);
// 合成の前処理出力を使う（顔の検出の代わり。動画は同じ台本から作った pulse-72bpm-20s.mp4）。
const rejectVitals = args.includes("--reject-vitals");
const synthetic = args.includes("--synthetic") || rejectVitals;
const given = args.find((arg) => !arg.startsWith("--"));
const videoPath = path.resolve(
	given ?? path.join(repoRoot, "fixtures/video/pulse-72bpm-20s.mp4"),
);
if (
	given &&
	(synthetic ||
		!args.includes("--consented") ||
		!args.includes("--single-speaker"))
) {
	console.error(
		"自分で用意した動画を使う場合は、本人の了承を得て、本人だけが映り他人の声が入っていないことを確認し、--consented --single-speaker を付けてください。--synthetic は併用できません。",
	);
	process.exit(2);
}
const mediaType = MEDIA_TYPES[path.extname(videoPath).toLowerCase()];
if (!mediaType || !fs.existsSync(videoPath)) {
	console.error(`動画が見つからないか、対応していない種類です: ${videoPath}`);
	process.exit(2);
}

const { env, cleanup } = createTestEnv();
const testDb = createTestDb();
// モデルの重みは、ダウンロード済みのもの（data/models）を使う。
const models = path.join(repoRoot, "data", "models");
if (fs.existsSync(models)) {
	fs.symlinkSync(models, path.join(env.dataDir, "models"), "dir");
}

let ok = false;
try {
	await insertTestUser(testDb);
	// hono の既定ランタイムも本物の DB から隔離し、通常のエラー処理を通す。
	Object.assign(process.env, {
		NODE_ENV: "test",
		DATABASE_URL: env.databaseUrl,
		DATA_DIR: env.dataDir,
	});
	const { createApp, createDomainServices, getAppRuntime } = await import(
		"../api/app/hono"
	);
	await (await getAppRuntime()).dbRuntime.close();
	const dbRuntime = {
		client: testDb.client,
		checkReady: async () => {
			testDb.db.run("SELECT 1");
		},
		close: async () => testDb.close(),
	};
	const services = createDomainServices(env, dbRuntime);
	const app = createApp({
		env,
		dbRuntime,
		authService: new AuthService(testDb.client, env),
		...services,
	});

	const video = await services.media.create(TEST_OWNER_ID, {
		filename: path.basename(videoPath),
		mediaType,
		stream: Bun.file(videoPath).stream(),
	});
	console.log(
		`動画: ${video.durationSec.toFixed(1)} 秒、${video.fps.toFixed(1)} fps、${video.width}x${video.height}、音声${video.hasAudio ? "あり" : "なし"}`,
	);
	const scopes: Scope[] = rejectVitals
		? ["vitals", "speech"]
		: CONSENT_POLICY.scopes
				.filter((item) => item.grantable && item.scope !== "ethnicity")
				.map((item) => item.scope as Scope);
	await services.consent.grant(TEST_OWNER_ID, video.id, {
		policyVersion: CONSENT_POLICY.version,
		scopes,
		method: "self",
		attestedByOwner: true,
	});
	const created = await services.analysis.create(TEST_OWNER_ID, video.id, {
		singleSpeakerConfirmed: true,
	});
	console.log(`ジョブ: ${created.stages.map((s) => s.stage).join(" → ")}`);

	const workerId = "smoke-runner";
	const api = createApiClient({
		baseUrl: "http://runner.local",
		token: env.workerToken,
		fetch: async (url, init) => app.fetch(new Request(url, init)),
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		retries: 0,
		retryDelayMs: 0,
	});
	const claimed = await api.claim(workerId);
	if (!claimed) throw new Error("ランナーがジョブを取得できませんでした");
	const outcome = await createJobRunner({
		api,
		workerId,
		repoRoot,
		shutdown: new AbortController().signal,
		log: (message) => console.error(`  [runner] ${message}`),
		commandFor: (stage, jobDir) => {
			if (rejectVitals && stage === "vitals") {
				// result.json の参照先を置かず、内部 API で artifact_missing にする。
				return [
					"cp",
					path.join(
						repoRoot,
						"fixtures/job-synthetic/stages/vitals/result.json",
					),
					path.join(jobDir, "stages", stage),
				];
			}
			return synthetic && stage === "prepare"
				? [
						"sh",
						"-c",
						'mkdir -p "$2" && cp -R "$1/." "$2"',
						"sh",
						path.join(repoRoot, "fixtures/job-synthetic/stages/prepare"),
						path.join(jobDir, "stages", "prepare"),
					]
				: stageCommand(stage, jobDir);
		},
	}).runJob(claimed);

	const job = await services.analysis.get(TEST_OWNER_ID, created.id);
	const results = await services.analysis.results(TEST_OWNER_ID, created.id);
	console.log(
		`\n結果: ランナー ${outcome} / ジョブ ${job.status}${job.error ? `（${job.error}）` : ""}`,
	);
	for (const stage of job.stages) {
		const result = results.find((item) => item.stage === stage.stage);
		const detail = result
			? `${result.reason ? ` ${result.reason}` : ""}${result.message ? `: ${result.message}` : ""} [指標 ${result.metrics.length}、区間 ${result.segments.length}、成果物 ${result.artifacts.length}]`
			: "";
		console.log(`  ${stage.stage.padEnd(11)} ${stage.status}${detail}`);
	}
	assert.equal(outcome, "succeeded", "ランナーが最後まで完了すること");
	assert.equal(job.stages.length, rejectVitals ? 5 : 9);
	assert.equal(results.length, job.stages.length);
	const noFace = !synthetic && !given;
	assert.equal(job.status, noFace ? "failed" : "succeeded");
	assert.equal(job.error, noFace ? "prepare_failed" : null);
	for (const stage of job.stages) {
		const result = results.find((item) => item.stage === stage.stage);
		assert.ok(result, stage.stage);
		if (rejectVitals && stage.stage === "vitals") {
			assert.equal(stage.status, "failed");
			assert.equal(result.status, "failed");
			assert.equal(result.reason, "invalid_result");
			assert.match(result.message ?? "", /artifact_missing/);
			assert.deepEqual(result.metrics, []);
			assert.deepEqual(
				await Bun.file(
					path.join(claimed.jobDir, "stages/vitals/result.json"),
				).json(),
				result,
			);
			continue;
		}
		const status = noFace ? "skipped" : "ok";
		const reason = noFace
			? stage.stage === "prepare"
				? "no_face"
				: "dependency_failed"
			: null;
		assert.equal(stage.status, status, stage.stage);
		assert.equal(result.status, status, stage.stage);
		assert.equal(result.reason, reason, stage.stage);
		assert.equal(stage.reason, reason, stage.stage);
		if (noFace && stage.stage !== "prepare") {
			assert.deepEqual(
				[result.metrics, result.segments, result.artifacts, result.models],
				[[], [], [], []],
			);
		}
	}
	const stagesDir = path.join(claimed.jobDir, "stages");
	if (noFace)
		assert.ok(!fs.existsSync(path.join(stagesDir, "prepare", "audio.wav")));
	const expected = synthetic
		? await Bun.file(
				path.join(repoRoot, "fixtures/job-synthetic/expected.json"),
			).json()
		: null;
	const speech = results.find((result) => result.stage === "speech");
	const lipsync = results.find((result) => result.stage === "lipsync");
	const words = (text: string) => text.toLowerCase().match(/[a-z]+/g);
	const near = (
		key: string,
		value: unknown,
		target: number,
		tolerance: number,
	) => {
		assert.ok(
			typeof value === "number" && Math.abs(value - target) <= tolerance,
			`${key} out of range: ${value}`,
		);
	};
	if (synthetic) {
		const transcript = speech?.segments
			.filter((segment) => segment.kind === "speech.utterance")
			.map((segment) => segment.label)
			.join(" ");
		assert.equal(speech?.status, "ok");
		assert.deepEqual(words(transcript ?? ""), words(expected.speech.text));
		const ratio = speech?.metrics.find(
			(metric) => metric.key === "speech.speech_ratio",
		);
		assert.equal(ratio?.unit, "ratio");
		assert.equal(ratio?.confidence, null);
		// 発話は4秒弱、動画全体は20秒。検出区間の端では短くなる。
		near("speech.speech_ratio", ratio.value, 0.17, 0.025);
	}
	if (rejectVitals) {
		const report = reportSchema.parse(
			await Bun.file(path.join(stagesDir, "report", "report.json")).json(),
		);
		assert.ok(
			report.findings.every((f) =>
				f.evidence.every((e) => !e.source.startsWith("vitals.")),
			),
		);
		assert.doesNotMatch(JSON.stringify(report), /心拍|呼吸数|瞬目/);
		const offset = lipsync?.metrics.find(
			(metric) => metric.key === "lipsync.av_offset",
		);
		assert.equal(offset?.unit, "ms");
		assert.ok(typeof offset.value === "number");
		const observation =
			/^音声と口の動きのずれは (-?\d+(?:\.\d+)?) ms でした。$/.exec(
				report.narrative ?? "",
			);
		assert.ok(observation, "説明文に受理された音声と映像のずれがあること");
		near(
			"report narrative offset",
			Number(observation[1]),
			offset.value,
			0.051,
		);
	} else if (synthetic) {
		const metrics = results.flatMap((result) => result.metrics);
		const metric = (key: string) => metrics.find((item) => item.key === key);
		near(
			"heart",
			metric("vitals.heart_rate")?.value,
			expected.vitals.heartRateBpm,
			3,
		);
		near(
			"respiration",
			metric("vitals.resp_rate")?.value,
			expected.vitals.respRatePerMin,
			2,
		);
		assert.equal(
			metric("vitals.blink_rate")?.detail.count,
			expected.vitals.blinkTimes.length,
		);
		near(
			"offset",
			metric("lipsync.av_offset")?.value,
			expected.lipsync.avOffsetMs,
			40,
		);
		assert.equal(metric("speech.language")?.value, expected.speech.language);
		const spec = facePartsSpecSchema.parse(
			await Bun.file(path.join(stagesDir, "faceparts", "spec.json")).json(),
		);
		near(
			"interpupillary",
			spec.eyes.interpupillary.value,
			expected.measurements["eyes.interpupillary"],
			0.1,
		);
		const report = reportSchema.parse(
			await Bun.file(path.join(stagesDir, "report", "report.json")).json(),
		);
		assert.ok(report.findings.some((f) => f.id === "heart_rate_reference"));
		assert.equal(metric("report.finding_count")?.value, report.findings.length);
	}
	ok = true;
	if (args.includes("--keep")) {
		console.log(`\nデータを残しました: ${env.dataDir}`);
	}
} finally {
	testDb.close();
	if (!args.includes("--keep")) cleanup();
}
console.log(ok ? "\nOK pipeline-smoke" : "\nFAIL pipeline-smoke");
process.exit(ok ? 0 : 1);
