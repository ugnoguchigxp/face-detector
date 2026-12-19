import { clamp, formatTime } from "./format";
import type { SegmentTimelineProps, SegmentTone } from "./types";

// 区間の種類は、色に加えて模様（斜線・点・格子）でも区別する。
const STRIPE =
	"repeating-linear-gradient(45deg, rgba(0,0,0,0.18) 0 3px, transparent 3px 7px)";
const DOTS = "radial-gradient(rgba(0,0,0,0.3) 1.2px, transparent 1.5px)";

const TONES: Record<
	SegmentTone,
	{ className: string; image?: string; size?: string }
> = {
	neutral: { className: "border-border-strong bg-slate-200 text-ink" },
	positive: {
		className: "border-brand-border bg-brand-soft text-brand-strong",
	},
	negative: {
		className: "border-red-300 bg-red-100 text-danger",
		image: STRIPE,
	},
	warning: {
		className: "border-amber-300 bg-amber-100 text-amber-900",
		image: DOTS,
		size: "6px 6px",
	},
};

/** 行ごとに区間を帯で出す。区間のクリックでその開始時刻へ移る。 */
export function SegmentTimeline({
	duration,
	tracks,
	currentTime,
	onSeek,
}: SegmentTimelineProps) {
	const span = duration > 0 ? duration : 1;
	const position = (t: number) => `${clamp(t / span, 0, 1) * 100}%`;
	const now =
		currentTime === undefined ? undefined : clamp(currentTime, 0, span);
	return (
		<div className="flex flex-col gap-1">
			<ul className="m-0 flex list-none flex-col gap-2 p-0">
				{tracks.map((track) => (
					<li key={track.id} className="flex items-center gap-2">
						<span className="w-24 shrink-0 text-sm text-muted-strong">
							{track.label}
						</span>
						<div className="relative h-8 min-w-0 flex-1 rounded-control border border-border bg-surface">
							{track.segments.map((segment, index) => {
								const tone = TONES[segment.tone ?? "neutral"];
								const left = clamp(segment.t0 / span, 0, 1);
								const right = clamp(segment.t1 / span, left, 1);
								const name = `${segment.label} ${formatTime(segment.t0)}〜${formatTime(segment.t1)}`;
								return (
									<button
										// biome-ignore lint/suspicious/noArrayIndexKey: 区間は表示専用で並べ替えない。
										key={`${index}-${segment.t0}`}
										type="button"
										title={name}
										aria-label={name}
										disabled={!onSeek}
										onClick={onSeek ? () => onSeek(segment.t0) : undefined}
										className={`absolute inset-y-0.5 min-w-1 overflow-hidden whitespace-nowrap rounded-sm border px-1 text-left text-xs enabled:hover:brightness-95 ${tone.className}`}
										style={{
											left: `${left * 100}%`,
											width: `${(right - left) * 100}%`,
											backgroundImage: tone.image,
											backgroundSize: tone.size,
										}}
									>
										{segment.label}
									</button>
								);
							})}
							{now === undefined ? null : (
								<div
									data-testid="timeline-cursor"
									className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-ink"
									style={{ left: position(now) }}
								/>
							)}
						</div>
					</li>
				))}
			</ul>
			<div
				className="flex justify-between pl-26 text-xs text-muted"
				aria-hidden="true"
			>
				<span>{formatTime(0)}</span>
				<span>{formatTime(span)}</span>
			</div>
		</div>
	);
}
