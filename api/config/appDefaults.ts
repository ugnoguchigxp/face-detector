import { DEV_WORKER_TOKEN } from "../../shared/dev-defaults.ts";

export const APP_CONFIG_DEFAULTS = {
	nodeEnv: "development",
	host: "127.0.0.1",
	port: 5173,
	databaseUrl: "data/sqlite.db",
	jwtSecret: "hono-standard-dev-jwt-secret-change-this-for-production",
	jwtAccessExpiresIn: "15m",
	jwtRefreshExpiresIn: "7d",
	loginRateLimitMaxAttempts: 5,
	loginRateLimitWindowSeconds: 300,
	appUrl: "http://localhost:5173",
	corsOrigins: ["http://localhost:5173"],
	trustProxy: true,
	cookieSameSite: "lax",
	dataDir: "data",
	workerToken: DEV_WORKER_TOKEN,
	maxUploadBytes: 524_288_000,
	maxVideoSeconds: 600,
	ffprobePath: "ffprobe",
	ffmpegPath: "ffmpeg",
} as const;
