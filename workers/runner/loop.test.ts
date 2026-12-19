import { describe, expect, it, vi } from "vitest";
import type { ClaimedJob } from "../../shared/schemas/job.schema";
import { NetworkError, type RunnerApi } from "./api-client";
import { abortableSleep, runLoop } from "./loop";

const job = { id: "j1" } as ClaimedJob;

function build(claims: (ClaimedJob | null | Error | string)[]) {
	const controller = new AbortController();
	const queue = [...claims];
	const claim = vi.fn(async () => {
		const next = queue.shift();
		if (next === undefined) {
			controller.abort();
			return null;
		}
		if (next instanceof Error || typeof next === "string") throw next;
		return next;
	});
	const sleeps: number[] = [];
	const logs: string[] = [];
	const runJob = vi.fn(async (_job: ClaimedJob) => "succeeded");
	const options = {
		api: { claim } as unknown as RunnerApi,
		workerId: "w1",
		runJob,
		signal: controller.signal,
		sleep: async (ms: number) => {
			sleeps.push(ms);
		},
		log: (message: string) => logs.push(message),
		idleMs: 2000,
		retryMs: 5000,
	};
	return { options, claim, sleeps, logs, runJob, controller };
}

describe("runLoop", () => {
	it("ジョブがあれば実行し、無ければ待ってから取り直す", async () => {
		const { options, runJob, sleeps, claim } = build([null, job, job]);
		await runLoop(options);
		expect(runJob).toHaveBeenCalledTimes(2);
		expect(sleeps).toEqual([2000, 2000]);
		expect(claim).toHaveBeenCalledWith("w1");
	});

	it("API に接続できない間は落ちずに待って再試行する", async () => {
		const { options, runJob, sleeps, logs } = build([
			new NetworkError("ECONNREFUSED"),
			new NetworkError("ECONNREFUSED"),
			"plain",
			job,
		]);
		await runLoop(options);
		expect(sleeps).toEqual([5000, 5000, 5000, 2000]);
		expect(logs[0]).toContain("claim failed: ECONNREFUSED");
		expect(logs[2]).toContain("claim failed: plain");
		expect(runJob).toHaveBeenCalledTimes(1);
	});

	it("runJob が例外を投げても続ける", async () => {
		const { options, runJob, logs } = build([job, job]);
		runJob.mockRejectedValueOnce(new Error("bad")).mockRejectedValueOnce("x");
		await runLoop(options);
		expect(runJob).toHaveBeenCalledTimes(2);
		expect(logs[0]).toContain("job j1 failed unexpectedly: bad");
		expect(logs[1]).toContain("failed unexpectedly: x");
	});

	it("停止の合図があれば新しいジョブを取らない", async () => {
		const { options, claim, controller } = build([job]);
		controller.abort();
		await runLoop(options);
		expect(claim).not.toHaveBeenCalled();
	});
});

describe("abortableSleep", () => {
	it("時間が来たら戻り、合図が立てば早く戻る", async () => {
		const began = Date.now();
		await abortableSleep(30, new AbortController().signal);
		expect(Date.now() - began).toBeGreaterThanOrEqual(25);

		const controller = new AbortController();
		const pending = abortableSleep(10_000, controller.signal);
		controller.abort();
		await pending;

		await abortableSleep(10_000, controller.signal);
	});
});
