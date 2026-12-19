import { describe, expect, it } from "vitest";
import { containedRect, pointToRatio } from "./subject-picker-math";

describe("containedRect", () => {
	it("pads above and below a wide video in a tall box", () => {
		expect(
			containedRect({ width: 400, height: 800 }, { width: 1600, height: 900 }),
		).toEqual({ left: 0, top: 287.5, width: 400, height: 225 });
	});

	it("pads left and right of a tall video in a wide box", () => {
		expect(
			containedRect({ width: 800, height: 400 }, { width: 900, height: 1600 }),
		).toEqual({ left: 287.5, top: 0, width: 225, height: 400 });
	});

	it("is null while the size is unknown", () => {
		expect(
			containedRect({ width: 0, height: 10 }, { width: 10, height: 10 }),
		).toBeNull();
		expect(
			containedRect({ width: 10, height: 10 }, { width: 0, height: 0 }),
		).toBeNull();
	});
});

describe("pointToRatio", () => {
	const media = { width: 1600, height: 900 };

	it("maps the corners of a wide video in a tall box to (0,0) and (1,1)", () => {
		const box = { width: 400, height: 800 };
		expect(pointToRatio({ x: 0, y: 287.5 }, box, media)).toEqual({
			x: 0,
			y: 0,
		});
		expect(pointToRatio({ x: 400, y: 512.5 }, box, media)).toEqual({
			x: 1,
			y: 1,
		});
		expect(pointToRatio({ x: 200, y: 400 }, box, media)).toEqual({
			x: 0.5,
			y: 0.5,
		});
	});

	it("ignores clicks on the padding of a wide video in a tall box", () => {
		const box = { width: 400, height: 800 };
		expect(pointToRatio({ x: 200, y: 100 }, box, media)).toBeNull();
		expect(pointToRatio({ x: 200, y: 700 }, box, media)).toBeNull();
	});

	it("maps the corners of a tall video in a wide box to (0,0) and (1,1)", () => {
		const box = { width: 800, height: 400 };
		const tall = { width: 900, height: 1600 };
		expect(pointToRatio({ x: 287.5, y: 0 }, box, tall)).toEqual({ x: 0, y: 0 });
		expect(pointToRatio({ x: 512.5, y: 400 }, box, tall)).toEqual({
			x: 1,
			y: 1,
		});
	});

	it("ignores clicks on the padding of a tall video in a wide box", () => {
		const box = { width: 800, height: 400 };
		const tall = { width: 900, height: 1600 };
		expect(pointToRatio({ x: 100, y: 200 }, box, tall)).toBeNull();
		expect(pointToRatio({ x: 700, y: 200 }, box, tall)).toBeNull();
	});

	it("ignores clicks while the video size is unknown", () => {
		expect(
			pointToRatio(
				{ x: 1, y: 1 },
				{ width: 100, height: 100 },
				{ width: 0, height: 0 },
			),
		).toBeNull();
	});
});
