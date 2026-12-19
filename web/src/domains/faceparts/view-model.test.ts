import {
	facePartsSpecSchema,
	KEYPOINT_NAMES,
	measureSchema,
} from "@shared/schemas/faceparts.schema";
import { describe, expect, it } from "vitest";
import { type ZodType, z } from "zod";
import { modifiedSpec, sampleResult, sampleSpec } from "./fixture";
import {
	buildColorRows,
	buildDiagram,
	buildKeypointCsv,
	buildKeypointRows,
	buildMeasureGroups,
	buildThirds,
	fileNameOf,
	formatPercent,
	formatRange,
	formatValue,
	formatWithUnit,
	measureText,
	pickArtifacts,
	toDiagramPoint,
} from "./view-model";

function countMeasures(schema: ZodType): number {
	if (schema === measureSchema) return 1;
	if (schema instanceof z.ZodObject) {
		return Object.values(schema.shape).reduce<number>(
			(sum, child) => sum + countMeasures(child as ZodType),
			0,
		);
	}
	return 0;
}

describe("formatting", () => {
	it("rounds mm, degrees and ratios", () => {
		expect(formatValue(176.652, "mm")).toBe("176.7");
		expect(formatValue(1.742, "deg")).toBe("1.7°");
		expect(formatValue(0.868, "ratio")).toBe("0.87");
		expect(formatValue(null, "mm")).toBe("—");
		expect(formatValue(-0.01, "mm")).toBe("0.0");
		expect(formatValue(-0.001, "deg")).toBe("0.0°");
		expect(formatValue(-2.34, "mm")).toBe("-2.3");
	});

	it("formats percent, ranges and values with units", () => {
		expect(formatPercent(0.184)).toBe("18.4%");
		expect(formatRange([-30, 30])).toBe("-30.0° 〜 30.0°");
		const mm = { value: 63.023, unit: "mm", confidence: 1, sd: null } as const;
		expect(formatWithUnit(mm)).toBe("63.0 mm");
		expect(formatWithUnit({ ...mm, value: null })).toBe("—");
		expect(formatWithUnit({ ...mm, unit: "deg", value: 2 })).toBe("2.0°");
		expect(measureText(mm)).toBe("63.0");
		expect(measureText({ ...mm, value: null })).toBeNull();
	});

	it("takes the file name from a path", () => {
		expect(fileNameOf("a/b/c.jpg")).toBe("c.jpg");
		expect(fileNameOf("spec.json")).toBe("spec.json");
	});
});

describe("buildMeasureGroups", () => {
	it("has a row for every measure in the schema", () => {
		const groups = buildMeasureGroups(sampleSpec);
		const rows = groups.flatMap((group) => group.rows);
		expect(rows.length).toBe(countMeasures(facePartsSpecSchema));
		expect(new Set(rows.map((item) => item.key)).size).toBe(rows.length);
		expect(groups.map((group) => group.title)).toEqual([
			"顔全体",
			"目",
			"眉",
			"鼻",
			"口",
			"あご",
			"左右差",
		]);
	});

	it("shows left and right (from the subject) side by side and marks low confidence", () => {
		const spec = modifiedSpec((draft) => {
			draft.nose.width.value = null;
			draft.eyes.right.width.confidence = 0.49;
			draft.eyes.left.width.sd = null;
		});
		const rows = buildMeasureGroups(spec).flatMap((group) => group.rows);
		const byKey = (key: string) => rows.find((item) => item.key === key);
		expect(byKey("nose.width")?.value).toBe("—");
		expect(byKey("eyes.left.width")).toMatchObject({
			side: "left",
			sideLabel: "左（本人から見て）",
			sd: "—",
			lowConfidence: false,
		});
		expect(byKey("eyes.right.width")).toMatchObject({
			side: "right",
			sideLabel: "右（本人から見て）",
			lowConfidence: true,
		});
		expect(byKey("nose.tipProjection")?.lowConfidence).toBe(true);
		expect(byKey("face.height")).toMatchObject({
			value: "176.7",
			unit: "mm",
			sd: "±0.2",
			side: null,
			sideLabel: null,
		});
		expect(byKey("eyes.left.tiltDeg")).toMatchObject({
			value: "1.7°",
			sd: "±0.3°",
		});
		expect(byKey("face.widthToHeight")).toMatchObject({
			value: "0.87",
			unit: "比",
		});
		expect(byKey("face.thirds.upper")).toMatchObject({
			value: "18.4%",
			unit: "%",
			sd: "±0.5%",
		});
	});
});

describe("buildThirds", () => {
	it("gives proportional widths and percentages", () => {
		expect(buildThirds(sampleSpec)).toEqual([
			{ key: "upper", label: "額", percent: "18.4%", flex: 0.184 },
			{ key: "middle", label: "鼻", percent: "40.2%", flex: 0.402 },
			{ key: "lower", label: "口元", percent: "41.4%", flex: 0.414 },
		]);
	});

	it("returns null when any part is missing", () => {
		const spec = modifiedSpec((draft) => {
			draft.face.thirds.middle.value = null;
		});
		expect(buildThirds(spec)).toBeNull();
		const lower = modifiedSpec((draft) => {
			draft.face.thirds.lower.value = null;
		});
		expect(buildThirds(lower)).toBeNull();
		const upper = modifiedSpec((draft) => {
			draft.face.thirds.upper.value = null;
		});
		expect(buildThirds(upper)).toBeNull();
	});
});

describe("buildColorRows", () => {
	it("uses a swatch only for valid #RRGGBB values", () => {
		const rows = buildColorRows({
			skin: "#C8967D",
			hair: null,
			iris: "red",
			lip: "#b4645a",
		});
		expect(rows).toEqual([
			{ key: "skin", label: "肌", swatch: "#C8967D", text: "#C8967D" },
			{ key: "hair", label: "髪", swatch: null, text: null },
			{ key: "iris", label: "瞳", swatch: null, text: "red" },
			{ key: "lip", label: "唇", swatch: "#b4645a", text: "#b4645a" },
		]);
	});
});

describe("keypoints", () => {
	it("lists every keypoint with one decimal", () => {
		const rows = buildKeypointRows(sampleSpec);
		expect(rows.map((item) => item.name)).toEqual([...KEYPOINT_NAMES]);
		expect(rows[0]).toEqual({
			name: "pupil_l",
			label: "瞳孔の中心（左）",
			x: "31.5",
			y: "0.0",
			z: "0.0",
		});
	});

	it("builds the CSV text", () => {
		const lines = buildKeypointCsv(sampleSpec).split("\n");
		expect(lines).toHaveLength(KEYPOINT_NAMES.length + 1);
		expect(lines[0]).toBe("name,x,y,z");
		expect(lines[1]).toBe("pupil_l,31.5,0.0,0.0");
		expect(lines).toContain("chin_tip,0.0,-120.3,4.4");
	});
});

describe("diagram", () => {
	it("flips only y (up is positive in the data, down in SVG)", () => {
		expect(toDiagramPoint([10, 20, 5])).toEqual({ x: 10, y: -20 });
		expect(toDiagramPoint([-3, -4, 1])).toEqual({ x: -3, y: 4 });
	});

	it("puts the subject's left on the right side and brows above eyes", () => {
		const diagram = buildDiagram(sampleSpec);
		const mark = (name: string) =>
			diagram.marks.find((item) => item.name === name);
		expect((mark("pupil_l")?.x ?? 0) > diagram.centerX).toBe(true);
		expect((mark("pupil_r")?.x ?? 0) < diagram.centerX).toBe(true);
		expect((mark("brow_peak_l")?.y ?? 0) < (mark("pupil_l")?.y ?? 0)).toBe(
			true,
		);
		expect((mark("chin_tip")?.y ?? 0) > (mark("nose_tip")?.y ?? 0)).toBe(true);
		expect(mark("pupil_l")).toMatchObject({
			side: "left",
			coords: "x 31.5, y 0.0, z 0.0 mm",
		});
		expect(mark("pupil_r")?.side).toBe("right");
		expect(mark("nose_tip")?.side).toBe("center");
		expect(diagram.marks).toHaveLength(KEYPOINT_NAMES.length);
	});

	it("draws the main dimensions with their measured values", () => {
		const diagram = buildDiagram(sampleSpec);
		const texts = Object.fromEntries(
			diagram.dimensions.map((item) => [
				item.id,
				`${item.label} ${item.valueText}`,
			]),
		);
		expect(texts).toEqual({
			"face-width": "顔の幅 153.3 mm",
			"face-height": "顔の高さ 176.7 mm",
			interpupillary: "瞳孔間 63.0 mm",
			"nose-length": "鼻の長さ 53.6 mm",
			"nose-width": "鼻の幅 35.7 mm",
			"mouth-width": "口の幅 49.1 mm",
		});
		const [minX, , width] = diagram.viewBox.split(" ").map(Number);
		expect((minX ?? 0) + (width ?? 0) / 2).toBeCloseTo(0, 0);
		expect(diagram.outline.startsWith("M")).toBe(true);
		expect(diagram.outline.endsWith("Z")).toBe(true);
		expect(diagram.sideLabels.map((item) => item.text)).toEqual([
			"本人の右",
			"本人の左",
		]);
	});
});

describe("pickArtifacts", () => {
	it("finds the faceparts artifacts by name", () => {
		const picked = pickArtifacts([sampleResult]);
		expect(picked.spec?.path).toBe("spec.json");
		expect(picked.brief?.path).toBe("modeling-brief.md");
		expect(picked.overlay?.path).toBe("overlay.jpg");
		expect(picked.front?.path).toBe("reference-front.jpg");
		expect(picked.side).toBeNull();
		expect(pickArtifacts([]).spec).toBeNull();
	});
});
