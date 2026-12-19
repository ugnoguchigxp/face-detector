import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppEnv } from "../app/env";
import { APP_CONFIG_DEFAULTS } from "../config/appDefaults";

/** 一時ディレクトリを dataDir にした試験用の設定。終わったら cleanup を呼ぶ。 */
export function createTestEnv(overrides: Partial<AppEnv> = {}): {
	env: AppEnv;
	cleanup: () => void;
} {
	const dataDir = mkdtempSync(path.join(tmpdir(), "fd-data-"));
	const env: AppEnv = {
		nodeEnv: "test",
		host: "127.0.0.1",
		port: 5173,
		databaseUrl: ":memory:",
		jwtSecret: "x".repeat(32),
		jwtAccessExpiresIn: "15m",
		jwtRefreshExpiresIn: "7d",
		loginRateLimitMaxAttempts: 5,
		loginRateLimitWindowSeconds: 300,
		appUrl: "http://localhost:5173",
		corsOrigins: ["http://localhost:5173"],
		trustProxy: true,
		secureCookie: false,
		cookieSameSite: "lax",
		securityHeadersMode: "auto",
		dataDir,
		workerToken: "t".repeat(32),
		maxUploadBytes: APP_CONFIG_DEFAULTS.maxUploadBytes,
		maxVideoSeconds: APP_CONFIG_DEFAULTS.maxVideoSeconds,
		ffprobePath: APP_CONFIG_DEFAULTS.ffprobePath,
		ffmpegPath: APP_CONFIG_DEFAULTS.ffmpegPath,
		...overrides,
	};
	return {
		env,
		cleanup: () => rmSync(dataDir, { recursive: true, force: true }),
	};
}
