import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createLineReader,
	parseProgressLine,
	stageEnvironment,
	startStageProcess,
} from "./stage-process";

const CHILD = path.join(import.meta.dirname, "fixtures", "stage-child.mjs");

describe("parseProgressLine", () => {
	it("progress が数値の JSON 行だけを進捗として扱う", () => {
		expect(
			parseProgressLine('{"progress": 0.42, "note": "顔を追跡中"}'),
		).toEqual({ progress: 0.42, note: "顔を追跡中" });
		expect(parseProgressLine('{"progress": 1}')).toEqual({
			progress: 1,
			note: null,
		});
	});

	it("範囲外は 0〜1 に収め、note は 200 文字までに切る", () => {
		expect(parseProgressLine('{"progress": 7}')?.progress).toBe(1);
		expect(parseProgressLine('{"progress": -3}')?.progress).toBe(0);
		const long = JSON.stringify({ progress: 0.1, note: "あ".repeat(300) });
		expect(parseProgressLine(long)?.note).toHaveLength(200);
		expect(parseProgressLine('{"progress": 0.1, "note": 5}')?.note).toBeNull();
	});

	it.each([
		"plain text",
		"",
		"42",
		"null",
		'"progress"',
		'{"progress": "0.5"}',
		'{"note": "x"}',
		"[1, 2]",
	])("進捗ではない行 %j は null", (line) => {
		expect(parseProgressLine(line)).toBeNull();
	});
});

describe("stageEnvironment", () => {
	it("内部 API のトークンだけを除いて渡す", () => {
		const source = { WORKER_TOKEN: "secret", PATH: "/bin", HOME: "/home/x" };
		expect(stageEnvironment(source)).toEqual({ PATH: "/bin", HOME: "/home/x" });
		expect(source.WORKER_TOKEN).toBe("secret");
	});
});

describe("createLineReader", () => {
	it("かたまりをまたぐ行を結合し、CRLF を取り除き、最後の行は end で渡す", () => {
		const lines: string[] = [];
		const reader = createLineReader((line) => lines.push(line));
		reader.push("ab");
		reader.push("c\r\nde\nf");
		expect(lines).toEqual(["abc", "de"]);
		reader.end();
		expect(lines).toEqual(["abc", "de", "f"]);
		reader.end();
		expect(lines).toHaveLength(3);
	});
});

describe("startStageProcess", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(path.join(os.tmpdir(), "runner-proc-"));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	const start = (mode: string, over: { timeoutMs?: number } = {}) => {
		const onProgress = vi.fn();
		const handle = startStageProcess({
			command: [process.execPath, CHILD, mode, "prepare", dir],
			cwd: dir,
			logPath: path.join(dir, "log.txt"),
			timeoutMs: over.timeoutMs ?? 20_000,
			killGraceMs: 300,
			onProgress,
		});
		return { handle, onProgress };
	};

	it("正常終了: 終了コード 0 と進捗・ログ", async () => {
		const { handle, onProgress } = start("progress");
		const exit = await handle.done;
		expect(exit).toMatchObject({
			exitCode: 0,
			stopReason: null,
			spawnError: null,
		});
		expect(onProgress).toHaveBeenCalledWith({ progress: 0.4, note: "途中" });
		expect(await readFile(path.join(dir, "log.txt"), "utf8")).toBe(
			"plain line\nwarn line\n",
		);
	});

	it("止める理由は最初のものだけが残る", async () => {
		const { handle } = start("hang");
		await new Promise((resolve) => setTimeout(resolve, 200));
		handle.stop("cancel");
		handle.stop("timeout");
		const exit = await handle.done;
		expect(exit.stopReason).toBe("cancel");
		expect(exit.signal).toBe("SIGTERM");
	});

	it("起動できないコマンドは spawnError になり、止める操作をしても落ちない", async () => {
		const handle = startStageProcess({
			command: [path.join(dir, "no-such-command")],
			cwd: dir,
			logPath: path.join(dir, "log.txt"),
			timeoutMs: 20_000,
			killGraceMs: 300,
			onProgress: vi.fn(),
		});
		handle.stop("cancel");
		const exit = await handle.done;
		expect(exit.spawnError).toContain("ENOENT");
		expect(exit.exitCode).toBeNull();
	});

	it("制限時間で止める", async () => {
		const { handle } = start("hang", { timeoutMs: 300 });
		expect((await handle.done).stopReason).toBe("timeout");
	});

	it("親が終わってもパイプを持つ孫プロセスが残っていても、戻ってくる", async () => {
		const began = Date.now();
		const { handle } = start("grandchild");
		const exit = await handle.done;
		expect(exit.exitCode).toBe(0);
		expect(Date.now() - began).toBeLessThan(2900);
	});
});
