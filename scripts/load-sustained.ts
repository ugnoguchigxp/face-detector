import { createHash, randomUUID } from "node:crypto";
import { statSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { AppDeps } from "../api/app/hono";
import { refreshTokens } from "../api/db/schema";
import {
	latencyPercentile,
	warmLoadWorkloads,
	withLoadServer,
} from "./load-server";
import { createLoadWorkloads } from "./load-workloads";

const { values } = parseArgs({
	args: process.argv.slice(2),
	options: {
		seconds: { type: "string", default: "600" },
		concurrency: { type: "string", default: "8" },
		"interval-ms": { type: "string", default: "100" },
		"sample-seconds": { type: "string", default: "60" },
		"max-p95-ms": { type: "string", default: "500" },
		output: { type: "string" },
	},
});

function integer(name: keyof typeof values, min: number, max: number) {
	const value = Number(values[name]);
	if (!Number.isInteger(value) || value < min || value > max) {
		throw new Error(`Invalid --${name}: ${min}..${max} required`);
	}
	return value;
}

const durationSeconds = integer("seconds", 1, 3600);
const concurrency = integer("concurrency", 1, 64);
const intervalMs = integer("interval-ms", 10, 1000);
const sampleSeconds = integer("sample-seconds", 1, 600);
const maxP95Ms = integer("max-p95-ms", 1, 60_000);
const fixtureRows = 10_000;

async function seedRefreshHistory(runtime: AppDeps) {
	const owner = await runtime.authService.createAdmin({
		email: "history@example.invalid",
		displayName: "Load history fixture",
		password: randomUUID(),
	});
	const createdAt = new Date();
	const expiresAt = new Date(createdAt.getTime() + 7 * 86_400_000);
	const batchSize = 250;
	for (let offset = 0; offset < fixtureRows; offset += batchSize) {
		const familyId = randomUUID();
		const rows = Array.from({ length: batchSize }, () => ({
			token: createHash("sha256").update(randomUUID()).digest("hex"),
			userId: owner.id,
			familyId,
			createdAt,
			expiresAt,
			consumedAt: createdAt,
		}));
		await runtime.dbRuntime.client.write.execute((db) =>
			db.insert(refreshTokens).values(rows).run(),
		);
	}
}

type Measurement = { elapsedMs: number; ok: boolean };

function summarize(name: string, measurements: Measurement[]) {
	const latencies = measurements.map((m) => m.elapsedMs).sort((a, b) => a - b);
	return {
		workload: name,
		requests: measurements.length,
		errors: measurements.filter((m) => !m.ok).length,
		p95Ms: latencies.length ? latencyPercentile(latencies, 0.95) : null,
		p99Ms: latencies.length ? latencyPercentile(latencies, 0.99) : null,
	};
}

await withLoadServer(async (runtime, baseUrl) => {
	await seedRefreshHistory(runtime);
	const workloads = await createLoadWorkloads(runtime, concurrency);
	await warmLoadWorkloads(workloads, baseUrl, concurrency);
	const read = workloads.find((workload) => workload.name === "profile-read");
	const refresh = workloads.find(
		(workload) => workload.name === "refresh-write",
	);
	if (!read || !refresh)
		throw new Error("Both authenticated workloads are required");

	const resources = () => ({
		rssBytes: process.memoryUsage().rss,
		walBytes:
			statSync(`${runtime.env.databaseUrl}-wal`, { throwIfNoEntry: false })
				?.size ?? 0,
	});
	const started = performance.now();
	const initialResources = resources();
	const deadline = started + durationSeconds * 1000;
	let sampleDeadline = started + sampleSeconds * 1000;
	let wave = 0;
	let reads: Measurement[] = [];
	let refreshes: Measurement[] = [];
	const samples: Array<{
		elapsedSeconds: number;
		rssBytes: number;
		walBytes: number;
		results: ReturnType<typeof summarize>[];
	}> = [];
	const captureSample = (now: number) => {
		samples.push({
			elapsedSeconds: Number(((now - started) / 1000).toFixed(2)),
			...resources(),
			results: [
				summarize(read.name, reads),
				summarize(refresh.name, refreshes),
			],
		});
		reads = [];
		refreshes = [];
	};
	while (performance.now() < deadline) {
		const waveStart = performance.now();
		await Promise.all(
			Array.from({ length: concurrency }, async (_, worker) => {
				// Each worker uses its own session. Rotate which workers refresh.
				const shouldRefresh = (worker + wave) % 4 === 0;
				const workload = shouldRefresh ? refresh : read;
				const began = performance.now();
				let ok = false;
				try {
					const response = await workload.request(baseUrl, worker);
					await response.arrayBuffer();
					ok = response.ok;
				} catch {
					// Count transport failures alongside non-success HTTP statuses.
				}
				(shouldRefresh ? refreshes : reads).push({
					elapsedMs: performance.now() - began,
					ok,
				});
			}),
		);
		wave += 1;
		const now = performance.now();
		if (now >= sampleDeadline || now >= deadline) {
			captureSample(now);
			sampleDeadline += sampleSeconds * 1000;
		}
		const waitMs =
			Math.min(waveStart + intervalMs, deadline) - performance.now();
		if (waitMs > 0) await Bun.sleep(waitMs);
	}
	if (reads.length || refreshes.length) captureSample(performance.now());

	const totals = [read.name, refresh.name].map((name) => {
		const selected = samples.flatMap((sample) =>
			sample.results.filter((result) => result.workload === name),
		);
		return {
			workload: name,
			requests: selected.reduce((n, result) => n + result.requests, 0),
			errors: selected.reduce((n, result) => n + result.errors, 0),
			maxWindowP95Ms: Math.max(...selected.map((result) => result.p95Ms ?? 0)),
			maxWindowP99Ms: Math.max(...selected.map((result) => result.p99Ms ?? 0)),
		};
	});
	const passed = totals.every(
		(total) =>
			total.requests > 0 &&
			total.errors === 0 &&
			total.maxWindowP95Ms <= maxP95Ms,
	);
	const report = {
		passed,
		measuredAt: new Date().toISOString(),
		bun: Bun.version,
		platform: `${process.platform}/${process.arch}`,
		durationSeconds,
		concurrency,
		intervalMs,
		sampleSeconds,
		maxP95Ms,
		fixtureRows,
		initialResources,
		totals,
		samples,
	};
	const serialized = `${JSON.stringify(report, null, 2)}\n`;
	if (values.output) writeFileSync(values.output, serialized);
	console.log(serialized);
	if (!passed) process.exitCode = 1;
});
