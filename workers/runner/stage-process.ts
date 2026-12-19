import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

// 段階の子プロセスの起動・進捗行の解釈・制限時間・停止（契約 §4）。

export type StageProgress = { progress: number; note: string | null };

export type StopReason = "timeout" | "cancel" | "abandon" | "shutdown";

export type StageProcessExit = {
	exitCode: number | null;
	signal: NodeJS.Signals | null;
	/** 自分が止めたときの理由。止めていなければ null。 */
	stopReason: StopReason | null;
	/** 標準エラーの末尾（最大 STDERR_TAIL_LINES 行）。 */
	stderrTail: string[];
	/** 起動できなかったときの内容。 */
	spawnError: string | null;
};

export type StageProcessOptions = {
	command: readonly string[];
	cwd: string;
	logPath: string;
	timeoutMs: number;
	/** SIGTERM を送ってから SIGKILL を送るまでの時間。 */
	killGraceMs: number;
	onProgress: (progress: StageProgress) => void;
};

export type StageProcessHandle = {
	/** SIGTERM を送り、killGraceMs 後にまだ生きていれば SIGKILL を送る。最初の理由だけが残る。 */
	stop(reason: StopReason): void;
	done: Promise<StageProcessExit>;
};

export const STDERR_TAIL_LINES = 20;
const NOTE_MAX_LENGTH = 200;
/** 子プロセスが終わった後、パイプが閉じるのを待つ時間。孫プロセスがパイプを持ち続けても止まらないようにする。 */
const PIPE_DRAIN_MS = 1000;

/** `{"progress": 0.42, "note": "…"}` の行だけを進捗として解釈する。それ以外は null。 */
export function parseProgressLine(line: string): StageProgress | null {
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		return null;
	}
	if (typeof value !== "object" || value === null) return null;
	const record = value as Record<string, unknown>;
	if (typeof record.progress !== "number") return null;
	return {
		progress: Math.min(1, Math.max(0, record.progress)),
		note:
			typeof record.note === "string"
				? record.note.slice(0, NOTE_MAX_LENGTH)
				: null,
	};
}

/** 受け取ったかたまりを行に分ける。最後の改行のない部分は end で渡す。 */
export function createLineReader(onLine: (line: string) => void) {
	let pending = "";
	return {
		push(chunk: string) {
			pending += chunk;
			let index = pending.indexOf("\n");
			while (index >= 0) {
				onLine(pending.slice(0, index).replace(/\r$/, ""));
				pending = pending.slice(index + 1);
				index = pending.indexOf("\n");
			}
		},
		end() {
			if (pending.length > 0) onLine(pending.replace(/\r$/, ""));
			pending = "";
		},
	};
}

/** 解析段階に渡す環境変数。内部 API のトークンは、段階とそのライブラリに渡さない。 */
export function stageEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const passed = { ...env };
	delete passed.WORKER_TOKEN;
	return passed;
}

export function startStageProcess(
	options: StageProcessOptions,
): StageProcessHandle {
	const [file = "", ...args] = options.command;
	// 新しいプロセスグループで起動し、uv が起こす孫プロセスごと止められるようにする。
	const child = spawn(file, args, {
		cwd: options.cwd,
		stdio: ["ignore", "pipe", "pipe"],
		detached: true,
		env: stageEnvironment(process.env),
	});
	const pid = child.pid;
	const log = createWriteStream(options.logPath, { flags: "a" });
	log.on("error", () => {});
	const stderrTail: string[] = [];
	let stopReason: StopReason | null = null;
	let spawnError: string | null = null;
	let termTimer: NodeJS.Timeout | undefined;
	let drainTimer: NodeJS.Timeout | undefined;

	const signalGroup = (signal: NodeJS.Signals) => {
		if (pid === undefined) return;
		try {
			process.kill(-pid, signal);
		} catch {
			// すでに終了している。
		}
	};

	const stdoutLines = createLineReader((line) => {
		const progress = parseProgressLine(line);
		if (progress) options.onProgress(progress);
		else log.write(`${line}\n`);
	});
	const stderrLines = createLineReader((line) => {
		stderrTail.push(line);
		if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
		log.write(`${line}\n`);
	});
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => stdoutLines.push(chunk));
	child.stderr.on("data", (chunk: string) => stderrLines.push(chunk));

	const stop = (reason: StopReason) => {
		if (stopReason !== null) return;
		stopReason = reason;
		signalGroup("SIGTERM");
		termTimer = setTimeout(() => signalGroup("SIGKILL"), options.killGraceMs);
	};
	const timeoutTimer = setTimeout(() => stop("timeout"), options.timeoutMs);

	const done = new Promise<StageProcessExit>((resolve) => {
		let exitCode: number | null = null;
		let exitSignal: NodeJS.Signals | null = null;
		let finished = false;
		const finish = () => {
			if (finished) return;
			finished = true;
			clearTimeout(timeoutTimer);
			clearTimeout(termTimer);
			clearTimeout(drainTimer);
			child.stdout.destroy();
			child.stderr.destroy();
			stdoutLines.end();
			stderrLines.end();
			log.end(() =>
				resolve({
					exitCode,
					signal: exitSignal,
					stopReason,
					stderrTail,
					spawnError,
				}),
			);
		};
		child.on("error", (error) => {
			if (pid !== undefined) return;
			spawnError = error.message;
			finish();
		});
		child.on("exit", (code, signal) => {
			exitCode = code;
			exitSignal = signal;
			// 止めた場合は、孫プロセスが残らないようにグループごと確実に終わらせる。
			if (stopReason !== null) signalGroup("SIGKILL");
			drainTimer = setTimeout(finish, PIPE_DRAIN_MS);
		});
		child.on("close", finish);
	});

	return { stop, done };
}
