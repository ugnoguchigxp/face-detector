import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppDeps } from "../api/app/hono";

export type LoadWorkload = {
	name: string;
	request: (baseUrl: string, worker: number) => Promise<Response>;
};

export async function withLoadServer<T>(
	run: (runtime: AppDeps, baseUrl: string) => Promise<T>,
): Promise<T> {
	const directory = mkdtempSync(path.join(tmpdir(), "hono-load-"));
	try {
		Object.assign(process.env, {
			NODE_ENV: "production",
			HOST: "127.0.0.1",
			PORT: "5173",
			DATABASE_URL: path.join(directory, "load.sqlite"),
			JWT_SECRET: "hono-standard-isolated-load-check-secret-2026",
			WORKER_TOKEN: "face-detector-isolated-load-check-token-2026",
			APP_URL: "http://127.0.0.1",
			CORS_ORIGINS: "http://127.0.0.1",
			AUTH_COOKIE_SECURE: "false",
			AUTH_COOKIE_SAME_SITE: "lax",
			SECURITY_HEADERS_MODE: "http",
		});
		const { readAppEnv } = await import("../api/app/env");
		const { runMigrations } = await import("../api/db/migrate");
		await runMigrations(readAppEnv());
		const { default: app, getAppRuntime } = await import("../api/app/hono");
		const runtime = await getAppRuntime();
		try {
			const server = Bun.serve({
				fetch: app.fetch,
				hostname: "127.0.0.1",
				port: 0,
			});
			const baseUrl = `http://127.0.0.1:${server.port}`;
			runtime.env.appUrl = baseUrl;
			runtime.env.corsOrigins = [baseUrl];
			try {
				return await run(runtime, baseUrl);
			} finally {
				await server.stop(true);
			}
		} finally {
			await runtime.dbRuntime.close();
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

export async function warmLoadWorkloads(
	workloads: LoadWorkload[],
	baseUrl: string,
	concurrency: number,
) {
	for (const workload of workloads) {
		for (let worker = 0; worker < concurrency; worker++) {
			const response = await workload.request(baseUrl, worker);
			await response.arrayBuffer();
			if (!response.ok)
				throw new Error(`Warmup failed: ${workload.name} (${response.status})`);
		}
	}
}

export function latencyPercentile(sorted: number[], fraction: number) {
	return Number(
		(sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0).toFixed(2),
	);
}
