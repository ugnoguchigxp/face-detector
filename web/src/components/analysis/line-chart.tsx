import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { clamp, formatTime } from "./format";
import { linePath } from "./path";
import { autoYDomain, formatTick, niceTicks, scaleLinear } from "./scale";
import type { LineChartProps } from "./types";

// SVG の座標系。幅 1000 × 高さ 100 を、親の幅と `height` に引き伸ばす（文字は HTML）。
const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 100;
const DEFAULT_HEIGHT = 160;
const KEY_STEP_SECONDS = 1;

// 系列は色と線種（実線・破線・点線…）の両方で区別する。
const SERIES_STYLES = [
	{ color: "#1f7a6a", dash: undefined },
	{ color: "#b45309", dash: "8 4" },
	{ color: "#4338ca", dash: "2 4" },
	{ color: "#9f1d1d", dash: "12 4 2 4" },
] as const;

function styleOf(index: number) {
	return SERIES_STYLES[
		index % SERIES_STYLES.length
	] as (typeof SERIES_STYLES)[number];
}

function maxTime(series: LineChartProps["series"]): number {
	let max = 0;
	for (const line of series) {
		for (const value of line.t)
			if (Number.isFinite(value) && value > max) max = value;
	}
	return max;
}

export function LineChart({
	series,
	unit,
	height = DEFAULT_HEIGHT,
	yDomain,
	duration,
	currentTime,
	onSeek,
	ariaLabel,
}: LineChartProps) {
	const overlayRef = useRef<HTMLDivElement>(null);
	const dragging = useRef(false);

	const end =
		duration !== undefined && duration > 0 ? duration : maxTime(series) || 1;
	const [yMin, yMax] = yDomain ?? autoYDomain(series);
	const toX = scaleLinear([0, end], [0, VIEW_WIDTH]);
	const toY = scaleLinear([yMin, yMax], [VIEW_HEIGHT, 0]);
	const yTicks = niceTicks(yMin, yMax);
	const xTicks = niceTicks(0, end);
	const paths = series.map((line) => linePath(line.t, line.y, toX, toY));
	const hasData = paths.some((path) => path !== "");
	const now =
		currentTime === undefined ? undefined : clamp(currentTime, 0, end);

	function seekFromPointer(event: PointerEvent<HTMLDivElement>) {
		const rect = overlayRef.current?.getBoundingClientRect();
		if (!rect || rect.width <= 0) return;
		onSeek?.(clamp((event.clientX - rect.left) / rect.width, 0, 1) * end);
	}

	function onPointerDown(event: PointerEvent<HTMLDivElement>) {
		dragging.current = true;
		event.currentTarget.setPointerCapture?.(event.pointerId);
		seekFromPointer(event);
	}

	function onPointerMove(event: PointerEvent<HTMLDivElement>) {
		if (dragging.current) seekFromPointer(event);
	}

	function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		const direction =
			event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
		if (direction === 0) return;
		event.preventDefault();
		onSeek?.(clamp((now ?? 0) + direction * KEY_STEP_SECONDS, 0, end));
	}

	return (
		<figure className="m-0 flex flex-col gap-1">
			<div className="flex gap-2">
				<div
					className="relative w-12 shrink-0 text-right text-xs text-muted"
					style={{ height }}
					aria-hidden="true"
				>
					{yTicks.map((tick) => (
						<span
							key={tick}
							className="absolute right-0 -translate-y-1/2 tabular-nums"
							style={{ top: `${toY(tick)}%` }}
						>
							{formatTick(tick, yTicks)}
						</span>
					))}
				</div>
				<div className="relative min-w-0 flex-1" style={{ height }}>
					<div role="img" aria-label={ariaLabel} className="absolute inset-0">
						<svg
							viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
							preserveAspectRatio="none"
							width="100%"
							height="100%"
							className="block rounded-control border border-border bg-surface"
							aria-hidden="true"
							focusable="false"
						>
							{yTicks.map((tick) => (
								<line
									key={tick}
									x1={0}
									x2={VIEW_WIDTH}
									y1={toY(tick)}
									y2={toY(tick)}
									stroke="#dde3ea"
									strokeWidth={1}
									vectorEffect="non-scaling-stroke"
								/>
							))}
							{paths.map((path, index) => {
								const style = styleOf(index);
								return (
									<path
										key={series[index]?.name ?? index}
										d={path}
										fill="none"
										stroke={style.color}
										strokeWidth={2}
										strokeDasharray={style.dash}
										strokeLinecap="round"
										strokeLinejoin="round"
										vectorEffect="non-scaling-stroke"
									/>
								);
							})}
						</svg>
						{hasData ? null : (
							<p className="absolute inset-0 m-0 flex items-center justify-center text-sm text-muted">
								表示できるデータがありません
							</p>
						)}
						{now === undefined ? null : (
							<div
								data-testid="chart-cursor"
								className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-ink"
								style={{ left: `${(now / end) * 100}%` }}
							/>
						)}
					</div>
					{onSeek ? (
						<div
							ref={overlayRef}
							role="slider"
							tabIndex={0}
							aria-label={`${ariaLabel}（再生位置）`}
							aria-orientation="horizontal"
							aria-valuemin={0}
							aria-valuemax={end}
							aria-valuenow={now ?? 0}
							aria-valuetext={formatTime(now ?? 0)}
							className="absolute inset-0 cursor-pointer touch-none rounded-control focus-visible:outline-2 focus-visible:outline-brand"
							onPointerDown={onPointerDown}
							onPointerMove={onPointerMove}
							onPointerUp={() => {
								dragging.current = false;
							}}
							onPointerCancel={() => {
								dragging.current = false;
							}}
							onKeyDown={onKeyDown}
						/>
					) : null}
				</div>
			</div>
			<div className="flex gap-2" aria-hidden="true">
				<div className="w-12 shrink-0" />
				<div className="relative h-4 min-w-0 flex-1 text-xs text-muted">
					{xTicks.map((tick) => (
						<span
							key={tick}
							className="absolute -translate-x-1/2 tabular-nums"
							style={{ left: `${(tick / end) * 100}%` }}
						>
							{formatTick(tick, xTicks)}
						</span>
					))}
				</div>
			</div>
			<p className="m-0 pl-14 text-xs text-muted">
				{unit ? `縦軸: ${unit} / ` : ""}横軸: 秒
			</p>
			{series.length > 1 ? (
				<figcaption className="flex flex-wrap gap-3 pl-14 text-xs text-muted-strong">
					{series.map((line, index) => {
						const style = styleOf(index);
						return (
							<span key={line.name} className="inline-flex items-center gap-1">
								<svg width="24" height="8" aria-hidden="true">
									<line
										x1="0"
										x2="24"
										y1="4"
										y2="4"
										stroke={style.color}
										strokeWidth={2}
										strokeDasharray={style.dash}
									/>
								</svg>
								{line.name}
							</span>
						);
					})}
				</figcaption>
			) : null}
		</figure>
	);
}
