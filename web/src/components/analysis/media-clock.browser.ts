// `<video>` のイベントと requestAnimationFrame を時計に結び付けるだけの薄い層。
import type { ClockEnv } from "./media-clock";

export const browserClockEnv: ClockEnv = {
	requestFrame: (callback) => requestAnimationFrame(callback),
	cancelFrame: (id) => cancelAnimationFrame(id),
	attach(element, handlers) {
		const target = element as unknown as HTMLVideoElement;
		const events: [string, () => void][] = [
			["loadedmetadata", handlers.onMetadata],
			["durationchange", handlers.onMetadata],
			["play", handlers.onPlay],
			["pause", handlers.onPause],
			["ended", handlers.onPause],
			["seeked", handlers.onSeeked],
		];
		for (const [name, listener] of events)
			target.addEventListener(name, listener);
		return () => {
			for (const [name, listener] of events) {
				target.removeEventListener(name, listener);
			}
		};
	},
};
