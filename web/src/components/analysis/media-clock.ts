// 動画と図で時刻を共有する hook。ブラウザに触る部分は `ClockEnv` として引数で受け取る
// （既定は media-clock.browser.ts。試験では偽の環境を渡す）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clamp } from "./format";
import { browserClockEnv } from "./media-clock.browser";
import type { MediaClock } from "./types";

/** `<video>` のうち、時計が使う部分。 */
export type MediaElementLike = {
	currentTime: number;
	readonly duration: number;
	readonly paused: boolean;
	play(): Promise<void> | void;
	pause(): void;
};

export type ClockHandlers = {
	/** 長さが分かった・変わった。 */
	onMetadata(): void;
	onPlay(): void;
	/** 一時停止・終了。 */
	onPause(): void;
	/** 位置が飛んだ（シーク完了）。 */
	onSeeked(): void;
};

export type ClockEnv = {
	requestFrame(callback: () => void): number;
	cancelFrame(id: number): void;
	/** 要素のイベントを結び付け、解除する関数を返す。 */
	attach(element: MediaElementLike, handlers: ClockHandlers): () => void;
};

function finiteDuration(element: MediaElementLike): number {
	return Number.isFinite(element.duration) && element.duration > 0
		? element.duration
		: 0;
}

/** 公開の `MediaClock` と同じ。試験では偽の要素も結び付けられる。 */
export type MediaClockHandle = Omit<MediaClock, "bind"> & {
	bind(element: MediaElementLike | null): void;
};

export function useMediaClock(
	env: ClockEnv = browserClockEnv,
): MediaClockHandle {
	const [time, setTime] = useState(0);
	const [duration, setDuration] = useState(0);
	const [playing, setPlaying] = useState(false);
	const elementRef = useRef<MediaElementLike | null>(null);
	const detachRef = useRef<(() => void) | null>(null);
	const frameRef = useRef<number | null>(null);

	const stopLoop = useCallback(() => {
		if (frameRef.current !== null) env.cancelFrame(frameRef.current);
		frameRef.current = null;
	}, [env]);

	const startLoop = useCallback(() => {
		stopLoop();
		const tick = () => {
			const element = elementRef.current;
			if (!element) return;
			setTime(element.currentTime);
			frameRef.current = env.requestFrame(tick);
		};
		frameRef.current = env.requestFrame(tick);
	}, [env, stopLoop]);

	const bind = useCallback(
		(element: MediaElementLike | null) => {
			if (element === elementRef.current) return;
			stopLoop();
			detachRef.current?.();
			detachRef.current = null;
			elementRef.current = element;
			if (!element) {
				setTime(0);
				setDuration(0);
				setPlaying(false);
				return;
			}
			setTime(element.currentTime);
			setDuration(finiteDuration(element));
			setPlaying(!element.paused);
			if (!element.paused) startLoop();
			detachRef.current = env.attach(element, {
				onMetadata: () => setDuration(finiteDuration(element)),
				onPlay: () => {
					setPlaying(true);
					startLoop();
				},
				onPause: () => {
					stopLoop();
					setPlaying(false);
					setTime(element.currentTime);
				},
				onSeeked: () => setTime(element.currentTime),
			});
		},
		[env, startLoop, stopLoop],
	);

	const seek = useCallback((t: number) => {
		const element = elementRef.current;
		if (!element || Number.isNaN(t)) return;
		const length = finiteDuration(element);
		// 長さが分からない間は、有限の時刻だけを受け付ける。
		if (length <= 0 && !Number.isFinite(t)) return;
		const target = length > 0 ? clamp(t, 0, length) : Math.max(0, t);
		element.currentTime = target;
		setTime(target);
	}, []);

	const play = useCallback(() => {
		const element = elementRef.current;
		if (!element) return;
		// 自動再生の制限などで拒否されても、画面の状態は動画の実際のイベントに任せる。
		Promise.resolve(element.play()).catch(() => undefined);
	}, []);

	const pause = useCallback(() => {
		elementRef.current?.pause();
	}, []);

	// 画面を離れるときに、イベントと描画待ちを解除する。
	useEffect(() => () => bind(null), [bind]);

	return useMemo(
		() => ({
			time,
			duration,
			playing,
			seek,
			play,
			pause,
			bind,
		}),
		[time, duration, playing, seek, play, pause, bind],
	);
}
