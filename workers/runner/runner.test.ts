import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FetchLike } from "./api-client";
import { startRunner } from "./runner";

const CHILD = path.join(import.meta.dirname, "fixtures", "stage-child.mjs");

let root: string;
beforeEach(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), "runner-app-"));
});
afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

type Call = { url: string; body: Record<string, unknown>; auth: string | null };

function fakeServer(handler: (call: Call) => Response | Error) {
	const calls: Call[] = [];
	const fetchFake: FetchLike = async (url, init) => {
		const headers = new Headers(init?.headers);
		const call: Call = {
			url,
			body: JSON.parse(String(init?.body)),
			auth: headers.get("Authorization"),
		};
		calls.push(call);
		const reply = handler(call);
		if (reply instanceof Error) throw reply;
		return reply;
	};
	return { fetchFake, calls };
}

describe("startRunner", () => {
	it("取得したジョブを実行して結果と完了を送り、SIGTERM で終了して後始末をする", async () => {
		const jobDir = path.join(root, "jobs", "j1");
		const claimed = {
			id: "j1",
			videoId: "v1",
			videoPath: path.join(root, "v.mp4"),
			jobDir,
			dataDir: root,
			modelsDir: path.join(root, "models"),
			scopes: ["speech"],
			stages: ["prepare"],
			subjectHint: null,
			language: "ja",
		};
		const proc = new EventEmitter();
		let claimCount = 0;
		const { fetchFake, calls } = fakeServer((call) => {
			if (call.url.endsWith("/jobs/claim")) {
				claimCount++;
				return claimCount === 1
					? new Response(JSON.stringify({ job: claimed }), { status: 200 })
					: new Response(null, { status: 204 });
			}
			if (call.url.endsWith("/heartbeat")) {
				return new Response(JSON.stringify({ cancelRequested: false }));
			}
			if (call.url.endsWith("/complete")) {
				// 完了を受けたあと、利用者が Ctrl-C を押した。
				setTimeout(() => proc.emit("SIGTERM"), 10);
			}
			return new Response(null, { status: 204 });
		});
		const logs: string[] = [];
		await startRunner({
			env: { API_URL: "http://api.test", WORKER_TOKEN: "secret" },
			fetch: fetchFake,
			processLike: proc as unknown as NodeJS.Process,
			log: (message) => logs.push(message),
			repoRoot: root,
			hostname: "host",
			idleMs: 20,
			retryMs: 20,
			jobOptions: {
				commandFor: (stage, dir) => [process.execPath, CHILD, "ok", stage, dir],
			},
		});

		const urls = calls.map((call) =>
			call.url.replace("http://api.test/api/internal", ""),
		);
		expect(urls).toContain("/jobs/claim");
		expect(urls).toContain("/jobs/j1/stages/prepare/result");
		expect(urls).toContain("/jobs/j1/complete");
		expect(calls.every((call) => call.auth === "Bearer secret")).toBe(true);
		const workerId = calls[0]?.body.workerId;
		expect(workerId).toMatch(/^runner-host-[0-9a-f]{8}$/);
		expect(calls.every((call) => call.body.workerId === workerId)).toBe(true);
		expect(
			calls.find((call) => call.url.endsWith("/complete"))?.body,
		).toMatchObject({ status: "succeeded" });
		const manifest = JSON.parse(
			await readFile(path.join(jobDir, "manifest.json"), "utf8"),
		);
		expect(manifest.language).toBe("ja");
		expect(logs.some((line) => line.includes("SIGTERM"))).toBe(true);
		expect(proc.listenerCount("SIGINT")).toBe(0);
		expect(proc.listenerCount("SIGTERM")).toBe(0);
	});

	it("結果の送信が一時的に失敗したら、間隔を空けて再送する", async () => {
		const proc = new EventEmitter();
		const claimed = {
			id: "j2",
			videoId: "v1",
			videoPath: path.join(root, "v.mp4"),
			jobDir: path.join(root, "jobs", "j2"),
			dataDir: root,
			modelsDir: path.join(root, "models"),
			scopes: ["speech"],
			stages: ["prepare"],
			subjectHint: null,
			language: "auto",
		};
		let claimed1 = false;
		let resultAttempts = 0;
		const { fetchFake } = fakeServer((call) => {
			if (call.url.endsWith("/jobs/claim")) {
				if (claimed1) return new Response(null, { status: 204 });
				claimed1 = true;
				return new Response(JSON.stringify({ job: claimed }));
			}
			if (call.url.endsWith("/heartbeat")) {
				return new Response(JSON.stringify({ cancelRequested: false }));
			}
			if (call.url.endsWith("/result")) {
				resultAttempts++;
				return resultAttempts === 1
					? new Response(JSON.stringify({ message: "busy" }), { status: 503 })
					: new Response(null, { status: 204 });
			}
			setTimeout(() => proc.emit("SIGTERM"), 5);
			return new Response(null, { status: 204 });
		});
		await startRunner({
			env: {},
			fetch: fetchFake,
			processLike: proc as unknown as NodeJS.Process,
			log: () => {},
			repoRoot: root,
			idleMs: 10,
			retryMs: 10,
			resultRetryDelayMs: 10,
			jobOptions: {
				commandFor: (stage, dir) => [process.execPath, CHILD, "ok", stage, dir],
			},
		});
		expect(resultAttempts).toBe(2);
	});

	it("API に接続できない間も落ちずに再試行し、SIGINT で終了する", async () => {
		const proc = new EventEmitter();
		let attempts = 0;
		const { fetchFake } = fakeServer(() => {
			attempts++;
			if (attempts === 3) setTimeout(() => proc.emit("SIGINT"), 5);
			return new Error("ECONNREFUSED");
		});
		const logs: string[] = [];
		await startRunner({
			env: {},
			fetch: fetchFake,
			processLike: proc as unknown as NodeJS.Process,
			log: (message) => logs.push(message),
			repoRoot: root,
			hostname: "host",
			idleMs: 10,
			retryMs: 10,
		});
		expect(attempts).toBeGreaterThanOrEqual(3);
		expect(
			logs.filter((line) => line.startsWith("claim failed")).length,
		).toBeGreaterThanOrEqual(3);
		expect(logs.some((line) => line.includes("SIGINT"))).toBe(true);
	});

	it("リポジトリの場所と実行ホスト名の既定値でも組み立てられる", async () => {
		const proc = new EventEmitter();
		const { fetchFake } = fakeServer(() => {
			setTimeout(() => proc.emit("SIGTERM"), 5);
			return new Response(null, { status: 204 });
		});
		await startRunner({
			env: {},
			fetch: fetchFake,
			processLike: proc as unknown as NodeJS.Process,
			log: () => {},
			idleMs: 10,
			retryMs: 10,
		});
	});
});
