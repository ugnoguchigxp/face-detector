import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApiClient, type FetchLike } from "./api-client";
import { createWorkerId, loadConfig } from "./config";
import { createJobRunner, type JobRunnerOptions } from "./job";
import { abortableSleep, IDLE_WAIT_MS, RETRY_WAIT_MS, runLoop } from "./loop";

// ランナー全体の組み立て。main.ts はこれを呼ぶだけ。

export type StartRunnerOptions = {
	env: Readonly<Record<string, string | undefined>>;
	fetch: FetchLike;
	/** 停止の合図を受け取る先（SIGINT / SIGTERM）。 */
	processLike: Pick<NodeJS.Process, "on" | "off">;
	log: (message: string) => void;
	/** 試験用の差し替え。 */
	repoRoot?: string;
	hostname?: string;
	idleMs?: number;
	retryMs?: number;
	resultRetryDelayMs?: number;
	jobOptions?: Partial<JobRunnerOptions>;
};

const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../..",
);

export const RESULT_RETRIES = 3;
export const RESULT_RETRY_DELAY_MS = 2000;

/** ランナーを動かし、停止の合図を受けて後始末が終わったら戻る。 */
export async function startRunner(options: StartRunnerOptions): Promise<void> {
	const config = loadConfig(options.env);
	const workerId = createWorkerId(options.hostname ?? os.hostname());
	const controller = new AbortController();
	const stop = (signal: string) => {
		options.log(
			`${signal} を受け取りました。実行中のジョブを止めて終了します。`,
		);
		controller.abort();
	};
	const onInt = () => stop("SIGINT");
	const onTerm = () => stop("SIGTERM");
	options.processLike.on("SIGINT", onInt);
	options.processLike.on("SIGTERM", onTerm);

	const api = createApiClient({
		baseUrl: config.apiUrl,
		token: config.workerToken,
		fetch: options.fetch,
		sleep: (ms) => abortableSleep(ms, controller.signal),
		retries: RESULT_RETRIES,
		retryDelayMs: options.resultRetryDelayMs ?? RESULT_RETRY_DELAY_MS,
	});
	const { runJob } = createJobRunner({
		api,
		workerId,
		repoRoot: options.repoRoot ?? REPO_ROOT,
		shutdown: controller.signal,
		log: options.log,
		...options.jobOptions,
	});
	options.log(`ランナーを開始しました（${workerId}、API: ${config.apiUrl}）。`);
	try {
		await runLoop({
			api,
			workerId,
			runJob,
			signal: controller.signal,
			sleep: abortableSleep,
			log: options.log,
			idleMs: options.idleMs ?? IDLE_WAIT_MS,
			retryMs: options.retryMs ?? RETRY_WAIT_MS,
		});
	} finally {
		options.processLike.off("SIGINT", onInt);
		options.processLike.off("SIGTERM", onTerm);
	}
	options.log("ランナーを終了しました。");
}
