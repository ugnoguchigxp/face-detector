import { describe, expect, it } from "vitest";
import { clamp, formatTime } from "./format";
import {
	autoYDomain,
	formatTick,
	invertLinear,
	niceTicks,
	scaleLinear,
} from "./scale";

describe("scaleLinear / invertLinear", () => {
	it("maps values to the range and back", () => {
		const toY = scaleLinear([0, 10], [100, 0]);
		expect(toY(0)).toBe(100);
		expect(toY(10)).toBe(0);
		expect(toY(2.5)).toBe(75);
		expect(invertLinear([0, 10], [100, 0])(75)).toBeCloseTo(2.5);
	});

	it("puts everything in the middle when the domain has no width", () => {
		expect(scaleLinear([3, 3], [0, 100])(3)).toBe(50);
	});
});

describe("niceTicks", () => {
	it("picks round values", () => {
		expect(niceTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
		expect(niceTicks(0, 1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
		expect(niceTicks(52.3, 87.9)).toEqual([60, 70, 80]);
		expect(niceTicks(-1, 1)).toEqual([-1, -0.5, 0, 0.5, 1]);
	});

	it("avoids floating point noise", () => {
		expect(niceTicks(0.05, 0.35)).toEqual([0.1, 0.2, 0.3]);
	});

	it("gives 3 to 5 ticks inside the range for many ranges", () => {
		for (let i = 0; i < 400; i += 1) {
			const min = Math.sin(i * 12.9898) * 500;
			const width = 10 ** (((i * 7) % 60) / 10 - 3) * (1 + (i % 9));
			const max = min + width;
			const ticks = niceTicks(min, max);
			expect(ticks.length).toBeGreaterThanOrEqual(3);
			expect(ticks.length).toBeLessThanOrEqual(5);
			for (const tick of ticks) {
				expect(tick).toBeGreaterThanOrEqual(min - 1e-9);
				expect(tick).toBeLessThanOrEqual(max + 1e-9);
			}
		}
	});

	it("handles degenerate input", () => {
		expect(niceTicks(2, 2)).toEqual([2]);
		expect(niceTicks(Number.NaN, 2)).toEqual([]);
		expect(niceTicks(10, 0)).toEqual(niceTicks(0, 10));
	});
});

describe("formatTick", () => {
	it("uses as many decimals as the step needs", () => {
		expect(formatTick(50, [0, 50, 100])).toBe("50");
		expect(formatTick(0.25, [0, 0.25, 0.5])).toBe("0.25");
		expect(formatTick(0.5, [0, 0.5, 1])).toBe("0.5");
		expect(formatTick(3, [3])).toBe("3");
	});
});

describe("autoYDomain", () => {
	it("adds a 5% margin around all series", () => {
		const [lo, hi] = autoYDomain([{ y: [10, null, 20] }, { y: [0, 100] }]);
		expect(lo).toBeCloseTo(-5);
		expect(hi).toBeCloseTo(105);
	});

	it("falls back to 0..1 when there is no value", () => {
		expect(autoYDomain([])).toEqual([0, 1]);
		expect(autoYDomain([{ y: [null, null] }])).toEqual([0, 1]);
	});

	it("widens a flat series", () => {
		expect(autoYDomain([{ y: [5, 5] }])).toEqual([4, 6]);
		expect(autoYDomain([{ y: [100, 100] }])).toEqual([95, 105]);
	});

	it("ignores non-finite values", () => {
		expect(autoYDomain([{ y: [Number.NaN, 1, 2] }])[0]).toBeCloseTo(0.95);
	});
});

describe("formatTime / clamp", () => {
	it("formats m:ss.s", () => {
		expect(formatTime(0)).toBe("0:00.0");
		expect(formatTime(5.04)).toBe("0:05.0");
		expect(formatTime(65.26)).toBe("1:05.3");
		expect(formatTime(59.96)).toBe("1:00.0");
		expect(formatTime(-3)).toBe("0:00.0");
		expect(formatTime(Number.NaN)).toBe("0:00.0");
	});

	it("clamps", () => {
		expect(clamp(5, 0, 3)).toBe(3);
		expect(clamp(-1, 0, 3)).toBe(0);
		expect(clamp(Number.NaN, 0, 3)).toBe(0);
		expect(clamp(Number.POSITIVE_INFINITY, 0, 3)).toBe(3);
	});
});
