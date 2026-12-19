// 値と画面座標の変換、目盛りの選び方、縦軸の範囲の決定（純粋な関数）。

export type Domain = [number, number];

export type SeriesLike = { y: readonly (number | null)[] };

/** 値を範囲 `[r0, r1]` の座標に写す。範囲の幅が 0 のときは中央に置く。 */
export function scaleLinear(domain: Domain, range: Domain) {
	const [d0, d1] = domain;
	const [r0, r1] = range;
	const span = d1 - d0;
	return (value: number): number =>
		span === 0 ? (r0 + r1) / 2 : r0 + ((value - d0) / span) * (r1 - r0);
}

/** `scaleLinear` の逆変換（座標から値）。 */
export function invertLinear(domain: Domain, range: Domain) {
	const toValue = scaleLinear(range, domain);
	return (position: number): number => toValue(position);
}

function isNumber(value: number | null | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

/**
 * 縦軸の範囲を決める。全系列の最小・最大に 5% の余白を足す。
 * 値が1種類だけのときは ±1（または絶対値の 5%）の余白。全部 null なら 0〜1。
 */
export function autoYDomain(series: readonly SeriesLike[]): Domain {
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	for (const line of series) {
		for (const value of line.y) {
			if (!isNumber(value)) continue;
			if (value < min) min = value;
			if (value > max) max = value;
		}
	}
	if (min > max) return [0, 1];
	if (min === max) {
		const pad = Math.max(Math.abs(min) * 0.05, 1);
		return [min - pad, max + pad];
	}
	const pad = (max - min) * 0.05;
	return [min - pad, max + pad];
}

function clean(value: number): number {
	return Number(value.toPrecision(12));
}

const STEP_MULTIPLIERS = [1, 2, 2.5, 5] as const;

function tickCount(min: number, max: number, step: number): number {
	return Math.floor(max / step + 1e-9) - Math.ceil(min / step - 1e-9) + 1;
}

/**
 * きりのよい値（1・2・2.5・5 × 10 のべき）の目盛りを、範囲の内側に選ぶ。
 * 本数は 5 本以下で、できるだけ多く（通常 3〜5 本）。
 */
export function niceTicks(min: number, max: number): number[] {
	if (!isNumber(min) || !isNumber(max)) return [];
	if (min === max) return [clean(min)];
	const [lo, hi] = min < max ? [min, max] : [max, min];
	const exponent = Math.floor(Math.log10((hi - lo) / 4));
	let step = 0;
	search: for (const e of [
		exponent - 1,
		exponent,
		exponent + 1,
		exponent + 2,
	]) {
		for (const multiplier of STEP_MULTIPLIERS) {
			const candidate = multiplier * 10 ** e;
			if (tickCount(lo, hi, candidate) <= 5) {
				step = candidate;
				break search;
			}
		}
	}
	const first = Math.ceil(lo / step - 1e-9);
	const last = Math.floor(hi / step + 1e-9);
	const ticks: number[] = [];
	for (let index = first; index <= last; index += 1) {
		ticks.push(clean(index * step));
	}
	return ticks;
}

/** 目盛りの間隔から、表示する小数の桁数を決めて整形する。 */
export function formatTick(value: number, ticks: readonly number[]): string {
	const a = ticks[0];
	const b = ticks[1];
	const step = a !== undefined && b !== undefined ? Math.abs(b - a) : 1;
	let digits = 0;
	while (
		digits < 6 &&
		Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-9
	) {
		digits += 1;
	}
	return value.toFixed(digits);
}
