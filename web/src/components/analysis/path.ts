// 系列を SVG のパス文字列にする（欠測 null で線を切る。点が多いときは間引く）。

export const MAX_POINTS = 2000;

type Point = { x: number; y: number };

function isNumber(value: number | null | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function fmt(value: number): string {
	return String(Number(value.toFixed(2)));
}

/** 欠測（null・非数）で区切った、画面座標の連続区間。 */
export function splitSegments(
	t: readonly number[],
	y: readonly (number | null)[],
	toX: (t: number) => number,
	toY: (y: number) => number,
): Point[][] {
	const segments: Point[][] = [];
	let current: Point[] = [];
	const length = Math.min(t.length, y.length);
	for (let index = 0; index < length; index += 1) {
		const time = t[index];
		const value = y[index];
		if (isNumber(time) && isNumber(value)) {
			current.push({ x: toX(time), y: toY(value) });
		} else if (current.length > 0) {
			segments.push(current);
			current = [];
		}
	}
	if (current.length > 0) segments.push(current);
	return segments;
}

/** 画素の列（x の整数部）ごとに、最小と最大の点だけを時刻順に残す。 */
export function decimate(points: readonly Point[]): Point[] {
	const result: Point[] = [];
	let index = 0;
	while (index < points.length) {
		const column = Math.floor((points[index] as Point).x);
		let low = index;
		let high = index;
		let next = index + 1;
		while (
			next < points.length &&
			Math.floor((points[next] as Point).x) === column
		) {
			if ((points[next] as Point).y < (points[low] as Point).y) low = next;
			if ((points[next] as Point).y > (points[high] as Point).y) high = next;
			next += 1;
		}
		const picked =
			low === high ? [low] : [Math.min(low, high), Math.max(low, high)];
		for (const position of picked) result.push(points[position] as Point);
		index = next;
	}
	return result;
}

/**
 * パス文字列を作る。全体の点が `MAX_POINTS` を超えたら、列ごとに間引く。
 * 1点だけの区間は、丸い線端で点として見えるよう長さ 0 の線にする。
 */
export function linePath(
	t: readonly number[],
	y: readonly (number | null)[],
	toX: (t: number) => number,
	toY: (y: number) => number,
): string {
	const segments = splitSegments(t, y, toX, toY);
	const total = segments.reduce((sum, segment) => sum + segment.length, 0);
	const shrink = total > MAX_POINTS;
	return segments
		.map((segment) => {
			const points = shrink ? decimate(segment) : segment;
			const [head, ...rest] = points as [Point, ...Point[]];
			const start = `M${fmt(head.x)} ${fmt(head.y)}`;
			if (rest.length === 0) return `${start}L${fmt(head.x)} ${fmt(head.y)}`;
			return start + rest.map((p) => `L${fmt(p.x)} ${fmt(p.y)}`).join("");
		})
		.join("");
}
