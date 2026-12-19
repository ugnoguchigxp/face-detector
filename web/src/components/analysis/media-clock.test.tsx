import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
	type ClockEnv,
	type ClockHandlers,
	type MediaElementLike,
	useMediaClock,
} from "./media-clock";

function fakeVideo(init: Partial<MediaElementLike> = {}) {
	const video = {
		currentTime: 0,
		duration: 10,
		paused: true,
		play: vi.fn(() => Promise.resolve()),
		pause: vi.fn(),
		...init,
	};
	return video as MediaElementLike & {
		play: ReturnType<typeof vi.fn>;
		pause: ReturnType<typeof vi.fn>;
	};
}

function fakeEnv() {
	let nextId = 1;
	const frames = new Map<number, () => void>();
	const detach = vi.fn();
	let handlers: ClockHandlers | undefined;
	const env: ClockEnv = {
		requestFrame: (callback) => {
			const id = nextId++;
			frames.set(id, callback);
			return id;
		},
		cancelFrame: (id) => {
			frames.delete(id);
		},
		attach: (_element, given) => {
			handlers = given;
			return detach;
		},
	};
	return {
		env,
		detach,
		frames,
		handlers: () => handlers as ClockHandlers,
		runFrame() {
			const [id, callback] = [...frames.entries()][0] ?? [];
			if (id === undefined || !callback) return;
			frames.delete(id);
			callback();
		},
	};
}

describe("useMediaClock", () => {
	it("does nothing while no video is bound", () => {
		const { env } = fakeEnv();
		const { result } = renderHook(() => useMediaClock(env));
		act(() => {
			result.current.seek(5);
			result.current.play();
			result.current.pause();
		});
		expect(result.current).toMatchObject({
			time: 0,
			duration: 0,
			playing: false,
		});
	});

	it("reads the initial state of the video and clamps seek to 0..duration", () => {
		const { env } = fakeEnv();
		const video = fakeVideo({ currentTime: 2, duration: 10 });
		const { result } = renderHook(() => useMediaClock(env));
		act(() => result.current.bind(video));
		expect(result.current).toMatchObject({
			time: 2,
			duration: 10,
			playing: false,
		});

		act(() => result.current.seek(99));
		expect(video.currentTime).toBe(10);
		expect(result.current.time).toBe(10);
		act(() => result.current.seek(-4));
		expect(video.currentTime).toBe(0);
		expect(result.current.time).toBe(0);
		act(() => result.current.seek(3.5));
		expect(result.current.time).toBe(3.5);
		act(() => result.current.seek(Number.NaN));
		expect(video.currentTime).toBe(3.5);
	});

	it("accepts only finite times while the duration is unknown", () => {
		const { env } = fakeEnv();
		const video = fakeVideo({ duration: Number.NaN });
		const { result } = renderHook(() => useMediaClock(env));
		act(() => result.current.bind(video));
		expect(result.current.duration).toBe(0);
		act(() => result.current.seek(Number.POSITIVE_INFINITY));
		expect(video.currentTime).toBe(0);
		act(() => result.current.seek(-2));
		expect(video.currentTime).toBe(0);
		act(() => result.current.seek(4));
		expect(video.currentTime).toBe(4);
	});

	it("updates time every frame only while playing", () => {
		const fake = fakeEnv();
		const video = fakeVideo();
		const { result } = renderHook(() => useMediaClock(fake.env));
		act(() => result.current.bind(video));
		expect(fake.frames.size).toBe(0);

		act(() => result.current.play());
		expect(video.play).toHaveBeenCalledOnce();
		video.currentTime = 1;
		(video as { paused: boolean }).paused = false;
		act(() => fake.handlers().onPlay());
		expect(result.current.playing).toBe(true);
		expect(fake.frames.size).toBe(1);

		video.currentTime = 1.25;
		act(() => fake.runFrame());
		expect(result.current.time).toBe(1.25);
		video.currentTime = 1.5;
		act(() => fake.runFrame());
		expect(result.current.time).toBe(1.5);
		expect(fake.frames.size).toBe(1);

		video.currentTime = 2;
		act(() => result.current.pause());
		expect(video.pause).toHaveBeenCalledOnce();
		(video as { paused: boolean }).paused = true;
		act(() => fake.handlers().onPause());
		expect(result.current).toMatchObject({ playing: false, time: 2 });
		expect(fake.frames.size).toBe(0);

		video.currentTime = 8;
		act(() => fake.runFrame());
		expect(result.current.time).toBe(2);
	});

	it("follows seeks and metadata events from the video itself", () => {
		const fake = fakeEnv();
		const video = fakeVideo({ duration: Number.NaN });
		const { result } = renderHook(() => useMediaClock(fake.env));
		act(() => result.current.bind(video));
		(video as { duration: number }).duration = 12;
		act(() => fake.handlers().onMetadata());
		expect(result.current.duration).toBe(12);
		video.currentTime = 6;
		act(() => fake.handlers().onSeeked());
		expect(result.current.time).toBe(6);
	});

	it("starts the frame loop when bound to a video that is already playing", () => {
		const fake = fakeEnv();
		const video = fakeVideo({ paused: false, currentTime: 1 });
		const { result } = renderHook(() => useMediaClock(fake.env));
		act(() => result.current.bind(video));
		expect(result.current.playing).toBe(true);
		expect(fake.frames.size).toBe(1);
	});

	it("ignores a frame that arrives after the video was unbound", () => {
		const fake = fakeEnv();
		const video = fakeVideo({ paused: false });
		const { result } = renderHook(() => useMediaClock(fake.env));
		act(() => result.current.bind(video));
		const [callback] = [...fake.frames.values()];
		act(() => result.current.bind(null));
		video.currentTime = 9;
		act(() => callback?.());
		expect(result.current.time).toBe(0);
		expect(fake.frames.size).toBe(0);
	});

	it("swallows a rejected play() request", async () => {
		const { env } = fakeEnv();
		const video = fakeVideo({
			play: vi.fn(() => Promise.reject(new Error("blocked"))),
		});
		const { result } = renderHook(() => useMediaClock(env));
		act(() => result.current.bind(video));
		await act(async () => result.current.play());
		expect(video.play).toHaveBeenCalledOnce();
	});

	it("releases the video on bind(null) and on unmount", () => {
		const fake = fakeEnv();
		const video = fakeVideo({ paused: false, currentTime: 3 });
		const { result, unmount } = renderHook(() => useMediaClock(fake.env));
		act(() => result.current.bind(video));
		act(() => result.current.bind(video));
		expect(fake.detach).not.toHaveBeenCalled();

		act(() => result.current.bind(null));
		expect(fake.detach).toHaveBeenCalledOnce();
		expect(fake.frames.size).toBe(0);
		expect(result.current).toMatchObject({
			time: 0,
			duration: 0,
			playing: false,
		});
		act(() => {
			result.current.seek(5);
			result.current.play();
			result.current.pause();
		});
		expect(video.currentTime).toBe(3);
		expect(video.play).not.toHaveBeenCalled();
		expect(video.pause).not.toHaveBeenCalled();

		act(() => result.current.bind(video));
		unmount();
		expect(fake.detach).toHaveBeenCalledTimes(2);
	});
});
