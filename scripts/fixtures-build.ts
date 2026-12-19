// fixtures/ の合成データを作る（契約 §12）。人物は映っていない。
// 必要なもの: ffmpeg、ffprobe、uv。生成物はコミットするので、作り直すのは定義を変えたときだけ。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(root, "fixtures");

function run(command: string, args: string[]): void {
	const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
	if (result.status !== 0) {
		throw new Error(`${command} ${args.join(" ")} failed`);
	}
}

fs.mkdirSync(path.join(fixtures, "video"), { recursive: true });
fs.mkdirSync(path.join(fixtures, "audio"), { recursive: true });

// 1. テストパターンの動画（2 秒、30fps、音声付き）
run("ffmpeg", [
	"-y",
	"-loglevel",
	"error",
	"-f",
	"lavfi",
	"-i",
	"testsrc=size=320x240:rate=30:duration=2",
	"-f",
	"lavfi",
	"-i",
	"sine=frequency=440:sample_rate=44100:duration=2",
	"-c:v",
	"libx264",
	"-pix_fmt",
	"yuv420p",
	"-c:a",
	"aac",
	"-shortest",
	"-movflags",
	"+faststart",
	"-map_metadata",
	"-1",
	path.join(fixtures, "video", "testsrc-2s.mp4"),
]);

// 2. 発話の音声（16kHz・モノラル・16bit）。音声は各自が用意し、`--speech-en` / `--speech-ja` で渡す。
//    文面は fixtures/audio/expected.json のとおりに読み上げたもの。英語は合成ジョブの発話区間（15〜19 秒）に収まる長さにする。
//    指定がなければ、すでに fixtures/audio にある音声をそのまま使う。
const SPEECH_INPUTS: Record<string, string> = {
	"--speech-en": "say-en.wav",
	"--speech-ja": "say-ja.wav",
};
const EN_MAX_SECONDS = 4;

function argValue(flag: string): string | undefined {
	const index = process.argv.indexOf(flag);
	if (index === -1) return undefined;
	const value = process.argv[index + 1];
	if (!value || value.startsWith("--")) throw new Error(`${flag} needs a file`);
	return value;
}

for (const [flag, filename] of Object.entries(SPEECH_INPUTS)) {
	const target = path.join(fixtures, "audio", filename);
	const input = argValue(flag);
	if (input) {
		run("ffmpeg", [
			"-y",
			"-loglevel",
			"error",
			"-i",
			path.resolve(input),
			"-ar",
			"16000",
			"-ac",
			"1",
			"-c:a",
			"pcm_s16le",
			"-map_metadata",
			"-1",
			"-fflags",
			"+bitexact",
			target,
		]);
	} else if (!fs.existsSync(target)) {
		throw new Error(
			`fixtures/audio/${filename} is missing: pass ${flag} <file>`,
		);
	}
}

const englishSeconds = Number(
	spawnSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-show_entries",
			"format=duration",
			"-of",
			"default=noprint_wrappers=1:nokey=1",
			path.join(fixtures, "audio", "say-en.wav"),
		],
		{ cwd: root, encoding: "utf8" },
	).stdout.trim(),
);
if (!(englishSeconds > 0 && englishSeconds <= EN_MAX_SECONDS)) {
	throw new Error(
		`fixtures/audio/say-en.wav must be 0-${EN_MAX_SECONDS} seconds (got ${englishSeconds})`,
	);
}

// 3. 脈と呼吸の合成動画、全段階の結果が揃ったジョブ
run("uv", [
	"run",
	"--project",
	"workers/common",
	"python",
	"workers/common/tools/build_fixtures.py",
	fixtures,
]);
console.log("fixtures: done");
