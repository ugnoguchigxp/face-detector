import { describe, expect, it } from "vitest";
import { decimate, linePath, MAX_POINTS, splitSegments } from "./path";

const toX = (t: number) => t;
const toY = (y: number) => y;

describe("linePath", () => {
	it("draws one connected line", () => {
		expect(linePath([0, 1, 2], [1, 2, 3], toX, toY)).toBe("M0 1L1 2L2 3");
	});

	it("breaks the line at null", () => {
		const path = linePath([0, 1, 2, 3, 4], [1, 2, null, 4, 5], toX, toY);
		expect(path).toBe("M0 1L1 2M3 4L4 5");
		expect(path.match(/M/g)).toHaveLength(2);
	});

	it("draws a lone point as a zero-length line", () => {
		expect(linePath([0, 1, 2], [null, 7, null], toX, toY)).toBe("M1 7L1 7");
	});

	it("does not fail when every value is null or the series is empty", () => {
		expect(linePath([0, 1], [null, null], toX, toY)).toBe("");
		expect(linePath([], [], toX, toY)).toBe("");
	});

	it("ignores points without a partner and non-finite values", () => {
		expect(linePath([0, 1, 2], [1, 2], toX, toY)).toBe("M0 1L1 2");
		expect(linePath([0, Number.NaN, 2], [1, 2, 3], toX, toY)).toBe(
			"M0 1L0 1M2 3L2 3",
		);
	});
});

describe("splitSegments", () => {
	it("returns the converted points per run", () => {
		const parts = splitSegments([0, 1, 2], [1, null, 3], (t) => t * 2, toY);
		expect(parts).toEqual([[{ x: 0, y: 1 }], [{ x: 4, y: 3 }]]);
	});
});

describe("decimation", () => {
	const count = 10_000;
	const t = Array.from({ length: count }, (_, i) => (i / count) * 100);
	const y = Array.from(
		{ length: count },
		(_, i) =>
			Math.sin(i / 7) * 50 + (i === 4321 ? 500 : 0) - (i === 7777 ? 400 : 0),
	);

	it("keeps the minimum and maximum while shrinking", () => {
		const path = linePath(t, y, (v) => v * 10, toY);
		const numbers = [...path.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) =>
			Number(m[2]),
		);
		expect(numbers.length).toBeLessThanOrEqual(2000 + 2);
		expect(numbers.length).toBeLessThan(count);
		expect(Math.max(...numbers)).toBeCloseTo(Math.max(...y), 1);
		expect(Math.min(...numbers)).toBeCloseTo(Math.min(...y), 1);
	});

	it("keeps points in time order and is used only above the limit", () => {
		const few = Array.from({ length: MAX_POINTS }, (_, i) => i);
		const exact = linePath(few, few, (v) => v / 100, toY);
		expect(exact.match(/L/g)).toHaveLength(MAX_POINTS - 1);
		const points = [
			{ x: 0.1, y: 5 },
			{ x: 0.5, y: 1 },
			{ x: 0.9, y: 9 },
			{ x: 1.2, y: 4 },
		];
		expect(decimate(points)).toEqual([
			{ x: 0.5, y: 1 },
			{ x: 0.9, y: 9 },
			{ x: 1.2, y: 4 },
		]);
		expect(
			decimate([
				{ x: 0.1, y: 1 },
				{ x: 0.2, y: 1 },
			]),
		).toEqual([{ x: 0.1, y: 1 }]);
		expect(decimate([])).toEqual([]);
	});
});
