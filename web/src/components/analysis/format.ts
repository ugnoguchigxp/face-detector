// 時刻の表示（m:ss.s）。全部品でこの関数を使う。

/** 秒を `m:ss.s` に整える。負・非数は 0 として扱う。 */
export function formatTime(seconds: number): string {
	const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	const tenths = Math.round(safe * 10);
	const minutes = Math.floor(tenths / 600);
	const rest = (tenths % 600) / 10;
	return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

/** 値を `[min, max]` に収める（NaN は min）。 */
export function clamp(value: number, min: number, max: number): number {
	if (Number.isNaN(value)) return min;
	return Math.min(max, Math.max(min, value));
}
