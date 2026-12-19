// 同意済みの解析と別に測った正解値を突き合わせる。出力は撮影条件ごとの集計のみ。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { facePartsSpecSchema } from "../shared/schemas/faceparts.schema";
import { stageResultSchema } from "../shared/schemas/stage-result.schema";

const reference = z
	.strictObject({
		heartRateBpm: z.number().positive(),
		respRatePerMin: z.number().nonnegative(),
		blinkCount: z.number().int().nonnegative(),
		interpupillaryMm: z.number().positive(),
		avOffsetMs: z.number(),
	})
	.partial()
	.refine((row) => Object.values(row).some((value) => value !== undefined));
const condition = z.string().trim().min(1);
const samples = z
	.array(
		z.strictObject({
			jobDir: z.string().min(1),
			consented: z.literal(true),
			lighting: condition,
			distance: condition,
			pose: condition,
			reference,
		}),
	)
	.min(1);

function readJson(file: string): unknown {
	return JSON.parse(readFileSync(file, "utf8"));
}

function measurements(job: string, expected: z.infer<typeof reference>) {
	const dir = path.join(job, "stages");
	if (!existsSync(dir)) throw new Error("解析ディレクトリがありません");
	function result(stage: "vitals" | "faceparts" | "lipsync") {
		const file = path.join(dir, stage, "result.json");
		if (!existsSync(file)) return;
		const parsed = stageResultSchema.parse(readJson(file));
		if (parsed.stage !== stage) throw new Error("段階名が一致しません");
		if (parsed.status === "ok") return parsed;
	}
	const vitals =
		expected.heartRateBpm !== undefined ||
		expected.respRatePerMin !== undefined ||
		expected.blinkCount !== undefined
			? result("vitals")
			: undefined;
	const face =
		expected.interpupillaryMm !== undefined ? result("faceparts") : undefined;
	const sync =
		expected.avOffsetMs !== undefined ? result("lipsync") : undefined;
	const spec = path.join(dir, "faceparts", "spec.json");
	return {
		heartRateBpm: vitals?.metrics.find((m) => m.key === "vitals.heart_rate")
			?.value,
		respRatePerMin: vitals?.metrics.find((m) => m.key === "vitals.resp_rate")
			?.value,
		blinkCount: vitals?.metrics.find((m) => m.key === "vitals.blink_rate")
			?.detail.count,
		interpupillaryMm:
			face?.artifacts.some(
				(a) => a.name === "faceparts.spec" && a.path === "spec.json",
			) && existsSync(spec)
				? facePartsSpecSchema.parse(readJson(spec)).eyes.interpupillary.value
				: null,
		avOffsetMs: sync?.metrics.find((m) => m.key === "lipsync.av_offset")?.value,
	};
}

export function evaluate(input: unknown, base: string) {
	const groups = new Map<
		string,
		{
			lighting: string;
			distance: string;
			pose: string;
			metric: string;
			total: number;
			missing: number;
			error: number;
		}
	>();
	for (const { jobDir, lighting, distance, pose, reference } of samples.parse(
		input,
	)) {
		const values = measurements(path.resolve(base, jobDir), reference);
		for (const [metric, target] of Object.entries(reference)) {
			const id = JSON.stringify([lighting, distance, pose, metric]);
			const row = groups.get(id) ?? {
				lighting,
				distance,
				pose,
				metric,
				total: 0,
				missing: 0,
				error: 0,
			};
			const value = values[metric as keyof typeof values];
			row.total++;
			if (typeof value === "number") row.error += Math.abs(value - target);
			else row.missing++;
			groups.set(id, row);
		}
	}
	return Array.from(groups.values(), ({ error, ...row }) => ({
		...row,
		missingRate: row.missing / row.total,
		mae: row.total === row.missing ? null : error / (row.total - row.missing),
	}));
}
if (import.meta.main) {
	const file = process.argv[2];
	if (!file) throw new Error("bun scripts/evaluate-samples.ts <samples.json>");
	console.log(
		JSON.stringify(evaluate(readJson(file), path.dirname(file)), null, 2),
	);
}
