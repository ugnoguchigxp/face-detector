import {
	FACE_SHAPES,
	facePartsSpecSchema,
	KEYPOINT_NAMES,
	measureSchema,
} from "@shared/schemas/faceparts.schema";
import { describe, expect, it } from "vitest";
import { type ZodType, z } from "zod";
import {
	COLOR_LABELS,
	FACE_SHAPE_LABELS,
	GROUP_TITLES,
	KEYPOINT_LABELS,
	MEASURE_LABELS,
	UNIT_LABELS,
} from "./labels";

/** スキーマから、測定値（measure）のパスを機械的に集める。左右は `*` にする。 */
function measurePaths(schema: ZodType, prefix: string): string[] {
	if (schema === measureSchema)
		return [prefix.replace(/\.(left|right)\./, ".*.")];
	if (schema instanceof z.ZodObject) {
		return Object.entries(schema.shape).flatMap(([key, child]) =>
			measurePaths(child as ZodType, prefix ? `${prefix}.${key}` : key),
		);
	}
	return [];
}

describe("labels", () => {
	it("names every measure in the spec schema", () => {
		const paths = [
			...new Set(
				measurePaths(facePartsSpecSchema, "").map((path) =>
					path.replace(/^\./, ""),
				),
			),
		];
		expect(paths.length).toBeGreaterThan(30);
		for (const path of paths) {
			expect(MEASURE_LABELS[path], path).toBeTruthy();
		}
		expect(Object.keys(MEASURE_LABELS).sort()).toEqual([...paths].sort());
	});

	it("names every keypoint, face shape, unit, group and color", () => {
		expect(Object.keys(KEYPOINT_LABELS).sort()).toEqual(
			[...KEYPOINT_NAMES].sort(),
		);
		expect(Object.keys(FACE_SHAPE_LABELS).sort()).toEqual(
			[...FACE_SHAPES].sort(),
		);
		expect(Object.keys(UNIT_LABELS).sort()).toEqual(["deg", "mm", "ratio"]);
		const colorKeys = Object.keys(facePartsSpecSchema.shape.colors.shape);
		expect(Object.keys(COLOR_LABELS).sort()).toEqual([...colorKeys].sort());
		for (const key of Object.keys(facePartsSpecSchema.shape)) {
			if (key in GROUP_TITLES)
				expect(GROUP_TITLES[key as keyof typeof GROUP_TITLES]).toBeTruthy();
		}
		for (const labels of [KEYPOINT_LABELS, FACE_SHAPE_LABELS, COLOR_LABELS]) {
			for (const label of Object.values(labels))
				expect(label.length).toBeGreaterThan(0);
		}
	});
});
