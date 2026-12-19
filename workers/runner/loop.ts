import type { ClaimedJob } from "../../shared/schemas/job.schema";
import type { RunnerApi } from "./api-client";

// 取得 → 実行 → 完了の繰り返し。

export const IDLE_WAIT_MS = 2000;
export const RETRY_WAIT_MS = 5000;

export type LoopOptions = {
	api: RunnerApi;
	workerId: string;
	runJob: (job: ClaimedJob) => Promise<unknown>;
	/** 停止の合図。立ったら新しいジョブを取らずに戻る。 */
	signal: AbortSignal;
	sleep: (ms: number, signal: AbortSignal) => Promise<void>;
	log: (message: string) => void;
	idleMs: number;
	retryMs: number;
};

/** 待機。signal が立ったらすぐ戻る。 */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});
}

export async function runLoop(options: LoopOptions): Promise<void> {
	while (!options.signal.aborted) {
		let job: ClaimedJob | null;
		try {
			job = await options.api.claim(options.workerId);
		} catch (error) {
			options.log(
				`claim failed: ${error instanceof Error ? error.message : String(error)}`,
			);
			await options.sleep(options.retryMs, options.signal);
			continue;
		}
		if (job === null) {
			await options.sleep(options.idleMs, options.signal);
			continue;
		}
		try {
			await options.runJob(job);
		} catch (error) {
			options.log(
				`job ${job.id} failed unexpectedly: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
}
