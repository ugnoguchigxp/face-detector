import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { evaluate } from "./evaluate-samples";

const sample = {
	jobDir: path.resolve("fixtures/job-synthetic"),
	consented: true,
	lighting: "day",
	distance: "1m",
	pose: "front",
	reference: { heartRateBpm: 70, blinkCount: 5, interpupillaryMm: 63 },
};

it("groups independent measurements and counts rejected results as missing", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "evaluation-"));
	try {
		const stage = path.join(dir, "stages/vitals");
		mkdirSync(stage, { recursive: true });
		const original = JSON.parse(
			readFileSync(
				path.join(sample.jobDir, "stages/vitals/result.json"),
				"utf8",
			),
		);
		writeFileSync(
			path.join(stage, "result.json"),
			JSON.stringify({
				...original,
				status: "failed",
				reason: "invalid_result",
				metrics: [],
				artifacts: [],
				segments: [],
			}),
		);
		const rejected = {
			...sample,
			jobDir: dir,
			reference: { heartRateBpm: 80 },
		};
		const rows = evaluate(
			[sample, rejected, { ...rejected, lighting: "dim" }],
			".",
		);
		expect(rows).toHaveLength(4);
		expect(rows[0]).toMatchObject({
			metric: "heartRateBpm",
			total: 2,
			missingRate: 0.5,
			mae: 2,
		});
		expect(rows[1]).toMatchObject({
			metric: "blinkCount",
			total: 1,
			missingRate: 0,
			mae: 0,
		});
		expect(rows[2]?.mae).toBeCloseTo(0.023, 4);
		expect(rows[3]).toMatchObject({
			lighting: "dim",
			missingRate: 1,
			mae: null,
		});
		expect(JSON.stringify(rows)).not.toContain(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
it("requires consent and a known reference", () => {
	expect(() => evaluate([{ ...sample, consented: false }], ".")).toThrow();
	expect(() => evaluate([{ ...sample, reference: {} }], ".")).toThrow();
	expect(() =>
		evaluate([{ ...sample, reference: { typo: 12 } }], "."),
	).toThrow();
});
