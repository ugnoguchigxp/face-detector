import { randomBytes } from "node:crypto";
import { DEV_WORKER_TOKEN } from "../../shared/dev-defaults";

// ランナーの設定（契約 §12）。開発用の既定のトークンは、API と同じ値を shared から読む。

export const DEFAULT_API_URL = "http://127.0.0.1:5173";
export const DEFAULT_WORKER_TOKEN = DEV_WORKER_TOKEN;

export type RunnerConfig = { apiUrl: string; workerToken: string };

function readSetting(
	env: Readonly<Record<string, string | undefined>>,
	key: string,
	fallback: string,
): string {
	const value = env[key]?.trim();
	return value ? value : fallback;
}

export function loadConfig(
	env: Readonly<Record<string, string | undefined>>,
): RunnerConfig {
	return {
		apiUrl: readSetting(env, "API_URL", DEFAULT_API_URL),
		workerToken: readSetting(env, "WORKER_TOKEN", DEFAULT_WORKER_TOKEN),
	};
}

/** `runner-<ホスト名>-<乱数>`。起動時に1つ作る。 */
export function createWorkerId(
	hostname: string,
	random: () => string = () => randomBytes(4).toString("hex"),
): string {
	return `runner-${hostname}-${random()}`;
}
