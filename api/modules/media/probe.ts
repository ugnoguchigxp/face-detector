import { spawn } from "node:child_process";
import { HttpError } from "../../app/http-error";

// ffprobe の実行と、その JSON の解釈（契約 §8 の 2 番、A1）。
// 解釈は純粋な関数に分け、子プロセスの実行は runFfprobe に閉じ込める。

export type ProbeResult = {
	durationSec: number;
	fps: number;
	width: number;
	height: number;
	hasAudio: boolean;
};

export type ProbeFn = (filePath: string) => Promise<ProbeResult>;

type FfprobeStream = {
	codec_type?: unknown;
	width?: unknown;
	height?: unknown;
	duration?: unknown;
	avg_frame_rate?: unknown;
	r_frame_rate?: unknown;
	nb_frames?: unknown;
	disposition?: { attached_pic?: unknown };
	tags?: { rotate?: unknown };
	side_data_list?: Array<{ rotation?: unknown }>;
};

type FfprobeJson = {
	format?: { duration?: unknown };
	streams?: FfprobeStream[];
};

// 実フレームレートとして扱う上限。これを超える r_frame_rate はタイムベースであり fps ではない。
const MAX_PLAUSIBLE_FPS = 240;

const notAVideo = () => new HttpError(422, "not_a_video");

function toPositive(value: unknown): number | null {
	const parsed = typeof value === "string" ? Number(value) : value;
	return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
		? parsed
		: null;
}

/** `"30000/1001"` 形式（または数値の文字列）を数値にする。0/0 や不正な値は null。 */
export function parseFrameRate(value: unknown): number | null {
	if (typeof value !== "string") return null;
	const [num, den, ...rest] = value.split("/");
	if (rest.length > 0) return null;
	const numerator = Number(num);
	const denominator = den === undefined ? 1 : Number(den);
	if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
	if (denominator === 0) return null;
	return toPositive(numerator / denominator);
}

function resolveFps(stream: FfprobeStream, durationSec: number): number | null {
	const average = parseFrameRate(stream.avg_frame_rate);
	if (average !== null) return average;
	const frames = toPositive(stream.nb_frames);
	if (frames !== null) return frames / durationSec;
	const nominal = parseFrameRate(stream.r_frame_rate);
	return nominal !== null && nominal <= MAX_PLAUSIBLE_FPS ? nominal : null;
}

function isQuarterTurn(stream: FfprobeStream): boolean {
	const rotations: unknown[] = [
		stream.tags?.rotate,
		...(stream.side_data_list ?? []).map((entry) => entry.rotation),
	];
	return rotations.some((value) => {
		const degrees = Number(value);
		return Number.isFinite(degrees) && Math.abs(degrees) % 180 === 90;
	});
}

/** パケットの時刻から測った長さとフレーム数（長さの情報が無い動画のための予備）。 */
export type MeasuredTiming = { durationSec: number; frames: number };

/** `ffprobe -show_entries packet=pts_time -of csv=p=0` の出力から、長さとフレーム数を求める。 */
export function parsePacketTimes(text: string): MeasuredTiming | null {
	const times = text
		.split("\n")
		.map((line) => line.trim().split(",")[0])
		.filter((field) => field !== "")
		.map(Number)
		.filter((time) => Number.isFinite(time) && time >= 0);
	if (times.length < 2) return null;
	const first = Math.min(...times);
	const last = Math.max(...times);
	if (last <= first) return null;
	// 最後のフレームの表示時間（平均の間隔）を足す。
	const durationSec = ((last - first) * times.length) / (times.length - 1);
	return { durationSec, frames: times.length };
}

function findVideoStream(json: unknown): {
	data: FfprobeJson;
	streams: FfprobeStream[];
	video: FfprobeStream | undefined;
} {
	const data = (json ?? {}) as FfprobeJson;
	const streams = Array.isArray(data.streams) ? data.streams : [];
	const video = streams.find(
		(stream) =>
			stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
	);
	return { data, streams, video };
}

/** 映像はあるが長さの情報が無い（MediaRecorder の録画など）場合に true。 */
export function needsMeasuredTiming(json: unknown): boolean {
	const { data, video } = findVideoStream(json);
	return (
		video !== undefined &&
		toPositive(data.format?.duration) === null &&
		toPositive(video.duration) === null
	);
}

/**
 * ffprobe の JSON から動画の情報を取り出す。映像が無い・長さや fps が分からない場合は 422 `not_a_video`。
 * 長さの情報が無い動画は、measured（パケットから測った値）を使う。
 */
export function parseProbeOutput(
	json: unknown,
	measured: MeasuredTiming | null = null,
): ProbeResult {
	const { data, streams, video } = findVideoStream(json);
	if (!video) throw notAVideo();

	const declared =
		toPositive(data.format?.duration) ?? toPositive(video.duration);
	const durationSec = declared ?? measured?.durationSec ?? null;
	const fps =
		durationSec === null
			? null
			: declared === null && measured
				? measured.frames / measured.durationSec
				: resolveFps(video, durationSec);
	const width = toPositive(video.width);
	const height = toPositive(video.height);
	if (
		durationSec === null ||
		fps === null ||
		width === null ||
		height === null
	) {
		throw notAVideo();
	}

	const swap = isQuarterTurn(video);
	return {
		durationSec,
		fps,
		width: swap ? height : width,
		height: swap ? width : height,
		hasAudio: streams.some((stream) => stream.codec_type === "audio"),
	};
}

const PROBE_TIMEOUT_MS = 120_000;

function runFfprobe(ffprobePath: string, args: string[]): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const child = spawn(ffprobePath, ["-v", "error", ...args], {
			stdio: ["ignore", "pipe", "ignore"],
			// 細工されたファイルで要求が止まり続けないようにする。超えたら読めない動画として扱う。
			timeout: PROBE_TIMEOUT_MS,
			killSignal: "SIGKILL",
		});
		const chunks: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
			else reject(notAVideo());
		});
	});
}

/** ffprobe を子プロセスで実行して解釈する。読めないファイルは 422 `not_a_video`。 */
export function createFfprobe(ffprobePath: string): ProbeFn {
	return async (filePath) => {
		const output = await runFfprobe(ffprobePath, [
			"-print_format",
			"json",
			"-show_format",
			"-show_streams",
			filePath,
		]);
		let json: unknown;
		try {
			json = JSON.parse(output);
		} catch {
			throw notAVideo();
		}
		const measured = needsMeasuredTiming(json)
			? parsePacketTimes(
					await runFfprobe(ffprobePath, [
						"-select_streams",
						"v:0",
						"-show_entries",
						"packet=pts_time",
						"-of",
						"csv=p=0",
						filePath,
					]),
				)
			: null;
		return parseProbeOutput(json, measured);
	};
}
