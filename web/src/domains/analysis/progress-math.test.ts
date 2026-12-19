import { describe, expect, it } from "vitest";
import { isFinishedStage, overallProgress, toPercent } from "./progress-math";

type S = Parameters<typeof overallProgress>[0][number];
const stage = (status: S["status"], progress = 0): S => ({ status, progress });

describe("overallProgress", () => {
	it("is 0 for no stages and for all-pending stages", () => {
		expect(overallProgress([])).toBe(0);
		expect(overallProgress([stage("pending"), stage("pending")])).toBe(0);
	});

	it("counts finished stages plus the running stage's progress", () => {
		expect(
			overallProgress([
				stage("ok", 1),
				stage("skipped"),
				stage("running", 0.5),
				stage("pending"),
			]),
		).toBeCloseTo(0.625);
		expect(overallProgress([stage("ok"), stage("running", 0.5)])).toBe(0.75);
	});

	it("counts failed and skipped stages as finished and reaches 1", () => {
		expect(overallProgress([stage("failed"), stage("skipped")])).toBe(1);
		expect(overallProgress([stage("ok"), stage("ok")])).toBe(1);
	});

	it("ignores the progress of non-running stages and clamps bad values", () => {
		expect(overallProgress([stage("pending", 0.9), stage("ok")])).toBe(0.5);
		expect(overallProgress([stage("running", 5)])).toBe(1);
		expect(overallProgress([stage("running", -1)])).toBe(0);
		expect(overallProgress([stage("running", Number.NaN)])).toBe(0);
	});
});

describe("isFinishedStage / toPercent", () => {
	it("classifies stage statuses", () => {
		expect(isFinishedStage("ok")).toBe(true);
		expect(isFinishedStage("skipped")).toBe(true);
		expect(isFinishedStage("failed")).toBe(true);
		expect(isFinishedStage("pending")).toBe(false);
		expect(isFinishedStage("running")).toBe(false);
	});

	it("rounds to an integer percent within 0-100", () => {
		expect(toPercent(0)).toBe(0);
		expect(toPercent(0.625)).toBe(63);
		expect(toPercent(1)).toBe(100);
		expect(toPercent(2)).toBe(100);
		expect(toPercent(-1)).toBe(0);
	});
});
