import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaimedJob } from "../../shared/schemas/job.schema";
import { manifestSchema } from "../../shared/schemas/job.schema";
import type { StageResult } from "../../shared/schemas/stage-result.schema";
import type { StageName } from "../../shared/schemas/stages";
import {
	ApiError,
	type HeartbeatInput,
	NetworkError,
	type RunnerApi,
} from "./api-client";
import { createJobRunner, type JobRunnerOptions } from "./job";

const CHILD = path.join(import.meta.dirname, "fixtures", "stage-child.mjs");

type Calls = {
	heartbeats: HeartbeatInput[];
	results: { stage: StageName; result: StageResult }[];
	completes: { status: string; error?: string }[];
};

type FakeOptions = {
	heartbeat?: (index: number, input: HeartbeatInput) => Promise<boolean>;
	submit?: (stage: StageName) => Promise<void>;
	complete?: () => Promise<void>;
};

function fakeApi(options: FakeOptions = {}): { api: RunnerApi; calls: Calls } {
	const calls: Calls = { heartbeats: [], results: [], completes: [] };
	const api: RunnerApi = {
		claim: async () => null,
		heartbeat: async (_jobId, _workerId, input) => {
			calls.heartbeats.push(input);
			const cancel = options.heartbeat
				? await options.heartbeat(calls.heartbeats.length - 1, input)
				: false;
			return { cancelRequested: cancel };
		},
		submitResult: async (_jobId, _workerId, stage, result) => {
			await options.submit?.(stage);
			calls.results.push({ stage, result });
		},
		complete: async (_jobId, _workerId, status, error) => {
			await options.complete?.();
			calls.completes.push({ status, ...(error ? { error } : {}) });
		},
	};
	return { api, calls };
}

let root: string;
let jobDir: string;

beforeEach(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), "runner-job-"));
	// 空白を含む jobDir でも壊れないこと。
	jobDir = path.join(root, "job dir", "j1");
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

function makeJob(over: Partial<ClaimedJob> = {}): ClaimedJob {
	return {
		id: "j1",
		videoId: "v1",
		videoPath: path.join(root, "video.mp4"),
		jobDir,
		dataDir: root,
		modelsDir: path.join(root, "models"),
		scopes: ["speech"],
		stages: ["prepare", "speech"],
		subjectHint: null,
		language: "auto",
		...over,
	};
}

function setup(
	modes: Partial<Record<StageName, string>>,
	fake: FakeOptions = {},
	extra: Partial<JobRunnerOptions> = {},
) {
	const { api, calls } = fakeApi(fake);
	const controller = new AbortController();
	const logs: string[] = [];
	const runner = createJobRunner({
		api,
		workerId: "w1",
		repoRoot: root,
		shutdown: controller.signal,
		log: (message) => logs.push(message),
		commandFor: (stage, dir) => [
			process.execPath,
			CHILD,
			modes[stage] ?? "ok",
			stage,
			dir,
		],
		heartbeatIntervalMs: 50,
		killGraceMs: 300,
		...extra,
	});
	return { runner, calls, controller, logs };
}

const started = (stage: StageName) =>
	existsSync(path.join(jobDir, `started-${stage}`));

async function pidOf(stage: StageName): Promise<number> {
	return Number(await readFile(path.join(jobDir, `pid-${stage}`), "utf8"));
}

/** 子プロセスが動き出す（pid を書く）まで待つ。負荷が高いと、起動より先に次の heartbeat が来るため。 */
async function untilStarted(stage: StageName): Promise<void> {
	for (let attempt = 0; attempt < 500; attempt++) {
		try {
			await readFile(path.join(jobDir, `pid-${stage}`), "utf8");
			return;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}
	throw new Error(`stage ${stage} did not start`);
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

describe("runJob", () => {
	it("正常系: manifest を書き、段階を順に起動し、結果2回と完了1回を送る", async () => {
		const { runner, calls } = setup({});
		expect(await runner.runJob(makeJob())).toBe("succeeded");

		const manifest = manifestSchema.parse(
			JSON.parse(await readFile(path.join(jobDir, "manifest.json"), "utf8")),
		);
		expect(manifest).toMatchObject({
			jobId: "j1",
			stages: ["prepare", "speech"],
			scopes: ["speech"],
			language: "auto",
		});
		expect(calls.results.map((r) => r.stage)).toEqual(["prepare", "speech"]);
		expect(calls.results.every((r) => r.result.status === "ok")).toBe(true);
		expect(calls.completes).toEqual([{ status: "succeeded" }]);
		// 段階ごとの開始の heartbeat
		expect(calls.heartbeats.map((h) => h.stage).slice(0, 1)).toEqual([
			"prepare",
		]);
		const prepareStart = Number(
			await readFile(path.join(jobDir, "started-prepare"), "utf8"),
		);
		const speechStart = Number(
			await readFile(path.join(jobDir, "started-speech"), "utf8"),
		);
		expect(speechStart).toBeGreaterThanOrEqual(prepareStart);
	});

	it("同意項目が足りない段階は起動せず skipped(scope_missing) を送る", async () => {
		const { runner, calls } = setup({});
		await runner.runJob(makeJob({ scopes: ["vitals"] }));
		expect(started("prepare")).toBe(true);
		expect(started("speech")).toBe(false);
		const speech = calls.results[1]?.result;
		expect(speech).toMatchObject({
			stage: "speech",
			status: "skipped",
			reason: "scope_missing",
			models: [],
			metrics: [],
			segments: [],
			artifacts: [],
		});
		expect(calls.completes).toEqual([{ status: "succeeded" }]);
	});

	it("必須の入力が失敗した段階は起動せず skipped(dependency_failed)", async () => {
		const { runner, calls } = setup({ prepare: "failed-result" });
		await runner.runJob(makeJob());
		expect(started("speech")).toBe(false);
		expect(calls.results[0]?.result).toMatchObject({
			status: "failed",
			reason: "no_face",
		});
		expect(calls.results[1]?.result).toMatchObject({
			stage: "speech",
			status: "skipped",
			reason: "dependency_failed",
		});
	});

	it("job.stages に前提の段階が無い場合も dependency_failed", async () => {
		const { runner, calls } = setup({});
		await runner.runJob(makeJob({ stages: ["speech"] }));
		expect(started("speech")).toBe(false);
		expect(calls.results[0]?.result.reason).toBe("dependency_failed");
	});

	it("終了コード 1 は failed(crashed) で、標準エラーが message に入る", async () => {
		const { runner, calls } = setup({ prepare: "crash" });
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		const result = calls.results[0]?.result;
		expect(result).toMatchObject({ status: "failed", reason: "crashed" });
		expect(result?.message).toContain("終了コード 1");
		expect(result?.message).toContain("boom1\nboom2");
	});

	it("標準エラーは末尾 20 行だけを message に入れる", async () => {
		const { runner, calls } = setup({ prepare: "stderr-many" });
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		const message = calls.results[0]?.result.message ?? "";
		expect(message).toContain("line 30");
		expect(message).toContain("line 11");
		expect(message).not.toContain("line 10\n");
	});

	it("標準エラーが空なら終了コードだけを書く / シグナルでの終了も crashed", async () => {
		const silent = setup({ prepare: "silent-exit" });
		await silent.runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(silent.calls.results[0]?.result.message).toBe(
			"段階が異常終了しました（終了コード 3 で終了）。",
		);
		const killed = setup({ prepare: "self-kill" });
		await killed.runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(killed.calls.results[0]?.result).toMatchObject({
			reason: "crashed",
		});
		expect(killed.calls.results[0]?.result.message).toContain("SIGKILL");
	});

	it.each([
		["nofile", "読み取れませんでした"],
		["broken", "読み取れませんでした"],
		["badschema", "契約の形式ではありません"],
		["wrongstage", "一致しません"],
	])(
		"result.json が不正（%s）なら failed(invalid_result)",
		async (mode, text) => {
			const { runner, calls } = setup({ prepare: mode });
			await runner.runJob(makeJob({ stages: ["prepare"] }));
			expect(calls.results[0]?.result).toMatchObject({
				status: "failed",
				reason: "invalid_result",
			});
			expect(calls.results[0]?.result.message).toContain(text);
		},
	);

	it("制限時間を超えたら子プロセスを止めて failed(timeout)", async () => {
		const { runner, calls } = setup(
			{ prepare: "hang" },
			{},
			{ timeoutSecFor: () => 1 },
		);
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(calls.results[0]?.result).toMatchObject({
			status: "failed",
			reason: "timeout",
		});
		expect(isAlive(await pidOf("prepare"))).toBe(false);
		expect(calls.completes).toEqual([{ status: "succeeded" }]);
	}, 15_000);

	it("SIGTERM を無視する子プロセスも、猶予の後に SIGKILL で止める", async () => {
		const { runner, calls } = setup(
			{ prepare: "stubborn" },
			{},
			{ timeoutSecFor: () => 1 },
		);
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(calls.results[0]?.result.reason).toBe("timeout");
		expect(isAlive(await pidOf("prepare"))).toBe(false);
	}, 15_000);

	it("起動できないコマンドは failed(crashed)", async () => {
		const { runner, calls } = setup(
			{},
			{},
			{ commandFor: () => [path.join(root, "no-such-command")] },
		);
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(calls.results[0]?.result).toMatchObject({
			status: "failed",
			reason: "crashed",
		});
		expect(calls.results[0]?.result.message).toContain("起動できませんでした");
	});

	it("段階の実行中に cancelRequested を受けたら子プロセスを止めて canceled で完了する", async () => {
		const { runner, calls } = setup(
			{ prepare: "hang" },
			{
				heartbeat: async (index) => {
					if (index < 1) return false;
					await untilStarted("prepare");
					return true;
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("canceled");
		expect(calls.completes).toEqual([{ status: "canceled" }]);
		expect(calls.results).toEqual([]);
		expect(started("speech")).toBe(false);
		expect(isAlive(await pidOf("prepare"))).toBe(false);
	}, 15_000);

	it("開始の heartbeat で cancelRequested なら、子プロセスを起動しない", async () => {
		const { runner, calls } = setup({}, { heartbeat: async () => true });
		expect(await runner.runJob(makeJob())).toBe("canceled");
		expect(started("prepare")).toBe(false);
		expect(calls.completes).toEqual([{ status: "canceled" }]);
	});

	it("進捗の行を heartbeat に反映し、JSON でない行は log.txt に入れる", async () => {
		const { runner, calls } = setup({ prepare: "progress" });
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(calls.heartbeats).toContainEqual({
			stage: "prepare",
			progress: 0.4,
			note: "途中",
		});
		expect(calls.heartbeats[0]).toEqual({ stage: "prepare", progress: 0 });
		const log = await readFile(
			path.join(jobDir, "stages", "prepare", "log.txt"),
			"utf8",
		);
		expect(log).toContain("plain line");
		expect(log).toContain("warn line");
		expect(log).not.toContain('"progress"');
	});

	it("heartbeat が重ならない（前の応答を待つ）", async () => {
		let active = 0;
		let maxActive = 0;
		const { runner, calls } = setup(
			{ prepare: "progress" },
			{
				heartbeat: async () => {
					active++;
					maxActive = Math.max(maxActive, active);
					await new Promise((resolve) => setTimeout(resolve, 120));
					active--;
					return false;
				},
			},
		);
		await runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(maxActive).toBe(1);
		expect(calls.completes).toEqual([{ status: "succeeded" }]);
	});

	it("heartbeat の一時的な失敗では止まらず、記録だけ残す", async () => {
		const { runner, calls, logs } = setup(
			{ prepare: "progress" },
			{
				heartbeat: async () => {
					throw new NetworkError("down");
				},
			},
		);
		expect(await runner.runJob(makeJob({ stages: ["prepare"] }))).toBe(
			"succeeded",
		);
		expect(logs.some((line) => line.includes("heartbeat failed: down"))).toBe(
			true,
		);
		expect(calls.results).toHaveLength(1);
	});

	it("heartbeat が文字列の例外でも落ちない", async () => {
		const { runner, logs } = setup(
			{},
			{
				heartbeat: async () => {
					throw "plain";
				},
			},
		);
		expect(await runner.runJob(makeJob({ stages: ["prepare"] }))).toBe(
			"succeeded",
		);
		expect(logs.some((line) => line.includes("heartbeat failed: plain"))).toBe(
			true,
		);
	});

	it("実行中に not_owner を受けたら子プロセスを止め、完了を送らない", async () => {
		const { runner, calls } = setup(
			{ prepare: "hang" },
			{
				heartbeat: async (index) => {
					if (index < 1) return false;
					await untilStarted("prepare");
					throw new ApiError(409, "not_owner");
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("abandoned");
		expect(calls.completes).toEqual([]);
		expect(calls.results).toEqual([]);
		expect(isAlive(await pidOf("prepare"))).toBe(false);
	}, 15_000);

	it("開始の heartbeat が 404 なら、起動せず放棄する", async () => {
		const { runner, calls } = setup(
			{},
			{
				heartbeat: async () => {
					throw new ApiError(404, "Not Found");
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("abandoned");
		expect(started("prepare")).toBe(false);
		expect(calls.completes).toEqual([]);
	});

	it("結果の送信で not_owner なら、以降を放棄して完了を送らない", async () => {
		const { runner, calls } = setup(
			{},
			{
				submit: async () => {
					throw new ApiError(409, "not_owner");
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("abandoned");
		expect(started("speech")).toBe(false);
		expect(calls.completes).toEqual([]);
	});

	it("結果が受け付けられなかった段階（422）だけを failed(invalid_result) にして、残りを続ける", async () => {
		let rejected = false;
		const { runner, calls, logs } = setup(
			{},
			{
				submit: async (stage) => {
					if (stage === "prepare" && !rejected) {
						rejected = true;
						throw new ApiError(422, "artifact_missing");
					}
				},
			},
		);
		// prepare が失敗したので、それを必須とする speech は dependency_failed になる。ジョブは最後まで進む。
		await runner.runJob(makeJob());
		expect(
			calls.results.map(({ stage, result }) => [
				stage,
				result.status,
				result.reason,
			]),
		).toEqual([
			["prepare", "failed", "invalid_result"],
			["speech", "skipped", "dependency_failed"],
		]);
		expect(calls.results[0].result.message).toContain("artifact_missing");
		expect(calls.completes).toHaveLength(1);
		expect(logs.join("\n")).toContain("prepare result rejected");
	});

	it("任意入力が拒否されたときも後続には受理済みの失敗だけを渡す", async () => {
		let rejected = false;
		const { runner, calls } = setup(
			{},
			{
				submit: async (stage) => {
					if (stage === "vitals" && !rejected) {
						rejected = true;
						throw new ApiError(422, "artifact_missing");
					}
				},
			},
			{
				commandFor: (stage, dir) =>
					stage === "report"
						? [process.execPath, CHILD, "inspect-input", stage, dir]
						: [process.execPath, CHILD, "ok", stage, dir],
			},
		);
		await runner.runJob(
			makeJob({ scopes: ["vitals"], stages: ["prepare", "vitals", "report"] }),
		);
		expect(calls.results.map(({ result }) => result.status)).toEqual([
			"ok",
			"failed",
			"ok",
		]);
		const seen = JSON.parse(
			await readFile(path.join(jobDir, "input-seen.json"), "utf8"),
		);
		expect(seen).toEqual(calls.results[1].result);
		expect(seen.reason).toBe("invalid_result");
	});

	it("置き換えた結果の送信で貸し出しを失っていたら放棄する", async () => {
		let count = 0;
		const { runner, calls } = setup(
			{},
			{
				submit: async () => {
					count += 1;
					throw count === 1
						? new ApiError(422, "artifact_missing")
						: new ApiError(409, "not_owner");
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("abandoned");
		expect(calls.completes).toEqual([]);
	});

	it("動画のディレクトリが無ければ作り直さず、ジョブを failed で完了する", async () => {
		const { runner, calls } = setup({});
		const gone = path.join(root, "videos", "erased");
		const result = await runner.runJob(
			makeJob({ jobDir: path.join(gone, "jobs", "j1") }),
		);
		expect(result).toBe("failed");
		expect(calls.completes[0].error).toContain("ENOENT");
		expect(existsSync(gone)).toBe(false);
		expect(calls.results).toEqual([]);
	});

	it("結果の送信が失敗し続けたらジョブを failed で完了する", async () => {
		const { runner, calls } = setup(
			{},
			{
				submit: async () => {
					throw new ApiError(500, "http_500");
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("failed");
		expect(calls.completes).toEqual([{ status: "failed", error: "http_500" }]);
	});

	it("例外が Error でなくても error に文字列を入れる", async () => {
		const { runner, calls } = setup(
			{},
			{
				submit: async () => {
					throw "oops";
				},
			},
		);
		await runner.runJob(makeJob());
		expect(calls.completes).toEqual([{ status: "failed", error: "oops" }]);
	});

	it("error は 2000 文字までに切る", async () => {
		const { runner, calls } = setup(
			{},
			{
				submit: async () => {
					throw new Error("x".repeat(5000));
				},
			},
		);
		await runner.runJob(makeJob());
		expect(calls.completes[0]?.error).toHaveLength(2000);
	});

	it("完了の送信に失敗しても落ちず、貸し出しを失っていれば放棄とする", async () => {
		const failing = setup(
			{},
			{
				complete: async () => {
					throw new NetworkError("down");
				},
			},
		);
		expect(await failing.runner.runJob(makeJob({ stages: ["prepare"] }))).toBe(
			"succeeded",
		);
		expect(
			failing.logs.some((line) => line.includes("complete failed: down")),
		).toBe(true);

		const nonError = setup(
			{},
			{
				complete: async () => {
					throw "bad";
				},
			},
		);
		await nonError.runner.runJob(makeJob({ stages: ["prepare"] }));
		expect(
			nonError.logs.some((line) => line.includes("complete failed: bad")),
		).toBe(true);

		const lost = setup(
			{},
			{
				complete: async () => {
					throw new ApiError(409, "not_owner");
				},
			},
		);
		expect(await lost.runner.runJob(makeJob({ stages: ["prepare"] }))).toBe(
			"abandoned",
		);
	});

	it("ランナーの停止を受けたら子プロセスを止め、runner_stopped で完了する", async () => {
		const { runner, calls, controller } = setup({ prepare: "hang" });
		const running = runner.runJob(makeJob());
		for (let tries = 0; tries < 100 && !started("prepare"); tries++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		controller.abort();
		expect(await running).toBe("failed");
		expect(calls.completes).toEqual([
			{ status: "failed", error: "runner_stopped" },
		]);
		expect(started("speech")).toBe(false);
		expect(isAlive(await pidOf("prepare"))).toBe(false);
	}, 15_000);

	it("停止の合図が先に立っていれば、何も起動せず runner_stopped で完了する", async () => {
		const { runner, calls, controller } = setup({});
		controller.abort();
		expect(await runner.runJob(makeJob())).toBe("failed");
		expect(started("prepare")).toBe(false);
		expect(calls.completes).toEqual([
			{ status: "failed", error: "runner_stopped" },
		]);
	});

	it("起動の直前に停止の合図が立った場合は、子プロセスを起動しない", async () => {
		const { runner, calls, controller } = setup(
			{ prepare: "hang" },
			{
				heartbeat: async () => {
					controller.abort();
					return false;
				},
			},
		);
		expect(await runner.runJob(makeJob())).toBe("failed");
		expect(calls.completes[0]?.error).toBe("runner_stopped");
		expect(started("prepare")).toBe(false);
	});

	it("既定の設定（時計・コマンド・制限時間）でも組み立てられる", () => {
		const { api } = fakeApi();
		const runner = createJobRunner({
			api,
			workerId: "w1",
			repoRoot: root,
			shutdown: new AbortController().signal,
		});
		expect(typeof runner.runJob).toBe("function");
	});
});
