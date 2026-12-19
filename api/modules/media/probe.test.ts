import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "../../app/http-error";
import {
	createFfprobe,
	needsMeasuredTiming,
	type ProbeResult,
	parseFrameRate,
	parsePacketTimes,
	parseProbeOutput,
} from "./probe";

const fixture = path.resolve(import.meta.dirname, "../../../fixtures/video");

function hasFfprobe(): boolean {
	try {
		execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

const videoStream = (extra: Record<string, unknown> = {}) => ({
	codec_type: "video",
	width: 320,
	height: 240,
	avg_frame_rate: "30000/1001",
	...extra,
});

function expectNotAVideo(fn: () => unknown) {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).status).toBe(422);
		expect((error as HttpError).message).toBe("not_a_video");
		return;
	}
	throw new Error("expected not_a_video");
}

describe("parseFrameRate", () => {
	it("parses fractions and plain numbers", () => {
		expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
		expect(parseFrameRate("30/1")).toBe(30);
		expect(parseFrameRate("25")).toBe(25);
	});

	it("rejects unusable values", () => {
		expect(parseFrameRate("0/0")).toBeNull();
		expect(parseFrameRate("30/0")).toBeNull();
		expect(parseFrameRate("0/1")).toBeNull();
		expect(parseFrameRate("a/b")).toBeNull();
		expect(parseFrameRate("1/2/3")).toBeNull();
		expect(parseFrameRate(undefined)).toBeNull();
		expect(parseFrameRate(30)).toBeNull();
	});
});

describe("parseProbeOutput", () => {
	it("reads duration, fps, size and audio", () => {
		const result = parseProbeOutput({
			format: { duration: "2.000000" },
			streams: [videoStream(), { codec_type: "audio" }],
		});
		expect(result).toEqual({
			durationSec: 2,
			fps: 30000 / 1001,
			width: 320,
			height: 240,
			hasAudio: true,
		} satisfies ProbeResult);
	});

	it("reports no audio when there is no audio stream", () => {
		const result = parseProbeOutput({
			format: { duration: "1" },
			streams: [videoStream()],
		});
		expect(result.hasAudio).toBe(false);
	});

	it("swaps width and height for quarter-turn rotation", () => {
		const base = { format: { duration: "1" } };
		const side = parseProbeOutput({
			...base,
			streams: [videoStream({ side_data_list: [{ rotation: -90 }] })],
		});
		expect([side.width, side.height]).toEqual([240, 320]);
		const tag = parseProbeOutput({
			...base,
			streams: [videoStream({ tags: { rotate: "270" } })],
		});
		expect([tag.width, tag.height]).toEqual([240, 320]);
		const upsideDown = parseProbeOutput({
			...base,
			streams: [videoStream({ side_data_list: [{ rotation: 180 }, {}] })],
		});
		expect([upsideDown.width, upsideDown.height]).toEqual([320, 240]);
	});

	it("falls back to the stream duration", () => {
		const result = parseProbeOutput({
			format: {},
			streams: [videoStream({ duration: "3.5" })],
		});
		expect(result.durationSec).toBe(3.5);
	});

	it("falls back from avg_frame_rate to nb_frames, then to a plausible r_frame_rate", () => {
		const base = { format: { duration: "2" } };
		const frames = parseProbeOutput({
			...base,
			streams: [videoStream({ avg_frame_rate: "0/0", nb_frames: "50" })],
		});
		expect(frames.fps).toBe(25);
		const nominal = parseProbeOutput({
			...base,
			streams: [videoStream({ avg_frame_rate: "0/0", r_frame_rate: "24/1" })],
		});
		expect(nominal.fps).toBe(24);
	});

	it("rejects inputs without usable video information", () => {
		const format = { duration: "2" };
		expectNotAVideo(() => parseProbeOutput(null));
		expectNotAVideo(() => parseProbeOutput({ streams: "x" }));
		expectNotAVideo(() =>
			parseProbeOutput({ format, streams: [{ codec_type: "audio" }] }),
		);
		expectNotAVideo(() =>
			parseProbeOutput({
				format,
				streams: [videoStream({ disposition: { attached_pic: 1 } })],
			}),
		);
		expectNotAVideo(() =>
			parseProbeOutput({ format: {}, streams: [videoStream()] }),
		);
		expectNotAVideo(() =>
			parseProbeOutput({
				format,
				streams: [
					videoStream({ avg_frame_rate: "0/0", r_frame_rate: "1000/1" }),
				],
			}),
		);
		expectNotAVideo(() =>
			parseProbeOutput({
				format,
				streams: [videoStream({ avg_frame_rate: "0/0" })],
			}),
		);
		expectNotAVideo(() =>
			parseProbeOutput({
				format,
				streams: [videoStream({ width: undefined })],
			}),
		);
		expectNotAVideo(() =>
			parseProbeOutput({ format, streams: [videoStream({ height: 0 })] }),
		);
	});
});

describe("videos without a declared duration", () => {
	it("measures the duration and frame count from packet times", () => {
		const text = Array.from({ length: 30 }, (_, index) =>
			(index / 30).toFixed(6),
		).join("\n");
		const measured = parsePacketTimes(`${text}\n\nN/A\n`);
		expect(measured?.frames).toBe(30);
		expect(measured?.durationSec).toBeCloseTo(1, 3);
		expect(parsePacketTimes("")).toBeNull();
		expect(parsePacketTimes("0.5\n")).toBeNull();
		expect(parsePacketTimes("0.5\n0.5\n")).toBeNull();
	});

	it("uses the measured timing only when no duration is declared", () => {
		const recorded = { streams: [videoStream({ avg_frame_rate: "1000/1" })] };
		expect(needsMeasuredTiming(recorded)).toBe(true);
		expect(needsMeasuredTiming({ streams: [] })).toBe(false);
		expect(
			needsMeasuredTiming({
				format: { duration: "2" },
				streams: [videoStream()],
			}),
		).toBe(false);
		expect(
			needsMeasuredTiming({ streams: [videoStream({ duration: "2" })] }),
		).toBe(false);
		const result = parseProbeOutput(recorded, { durationSec: 4, frames: 100 });
		expect(result.durationSec).toBe(4);
		expect(result.fps).toBe(25);
		expectNotAVideo(() => parseProbeOutput(recorded, null));
		const declared = parseProbeOutput(
			{ format: { duration: "2" }, streams: [videoStream()] },
			{ durationSec: 4, frames: 100 },
		);
		expect(declared.durationSec).toBe(2);
		expect(declared.fps).toBeCloseTo(29.97, 2);
	});
});

function hasVp8Encoder(): boolean {
	try {
		return execFileSync("ffmpeg", ["-hide_banner", "-encoders"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).includes("libvpx");
	} catch {
		return false;
	}
}

describe("createFfprobe", () => {
	let dir: string;
	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-probe-"));
	});
	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	async function fakeFfprobe(name: string, output: string): Promise<string> {
		const file = path.join(dir, name);
		await fs.writeFile(file, `#!/bin/sh\nprintf '%s' '${output}'\n`, {
			mode: 0o755,
		});
		return file;
	}

	it.skipIf(!hasFfprobe())(
		"probes the synthetic fixture with the real ffprobe",
		async () => {
			const result = await createFfprobe("ffprobe")(
				path.join(fixture, "testsrc-2s.mp4"),
			);
			expect(result.durationSec).toBeCloseTo(2, 1);
			expect(result.fps).toBe(30);
			expect(result.hasAudio).toBe(true);
			expect([result.width, result.height]).toEqual([320, 240]);
		},
	);

	it.skipIf(!hasFfprobe() || !hasVp8Encoder())(
		"measures a streamed webm that declares no duration (browser recording)",
		async () => {
			// 出力先がパイプだと、ブラウザの録画と同じく、長さが書き込まれない。
			const file = path.join(dir, "recorded.webm");
			await fs.writeFile(
				file,
				execFileSync(
					"ffmpeg",
					[
						"-v",
						"error",
						"-f",
						"lavfi",
						"-i",
						"testsrc=d=1:s=160x120:r=30",
						"-c:v",
						"libvpx",
						"-f",
						"webm",
						"pipe:1",
					],
					{ maxBuffer: 16 * 1024 * 1024 },
				),
			);
			const result = await createFfprobe("ffprobe")(file);
			expect(result.durationSec).toBeCloseTo(1, 1);
			expect(result.fps).toBeCloseTo(30, 0);
			expect([result.width, result.height]).toEqual([160, 120]);
			expect(result.hasAudio).toBe(false);
		},
	);

	it.skipIf(!hasFfprobe())("rejects a file that is not media", async () => {
		const file = path.join(dir, "note.txt");
		await fs.writeFile(file, "hello");
		await expect(createFfprobe("ffprobe")(file)).rejects.toMatchObject({
			status: 422,
			message: "not_a_video",
		});
	});

	it("rejects when ffprobe cannot be started", async () => {
		await expect(
			createFfprobe(path.join(dir, "missing-binary"))("x"),
		).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("rejects output without a video stream and output that is not JSON", async () => {
		const noVideo = await fakeFfprobe("no-video", "{}");
		await expect(createFfprobe(noVideo)("x")).rejects.toMatchObject({
			status: 422,
			message: "not_a_video",
		});
		const garbage = await fakeFfprobe("garbage", "not json");
		await expect(createFfprobe(garbage)("x")).rejects.toMatchObject({
			status: 422,
			message: "not_a_video",
		});
	});
});
