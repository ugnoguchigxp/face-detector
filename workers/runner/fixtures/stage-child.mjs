// ランナーの試験用の、段階を模した子プロセス。
// 使い方: node stage-child.mjs <mode> <stage> <jobDir>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [mode, stage, jobDir] = process.argv.slice(2);
const dir = path.join(jobDir, "stages", stage);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(jobDir, `started-${stage}`), String(Date.now()));
fs.writeFileSync(path.join(jobDir, `pid-${stage}`), String(process.pid));

const result = (over = {}) => ({
	schemaVersion: 1,
	stage,
	status: "ok",
	reason: null,
	message: null,
	startedAt: "2026-01-01T00:00:00.000Z",
	finishedAt: "2026-01-01T00:00:01.000Z",
	models: [],
	metrics: [],
	segments: [],
	artifacts: [],
	...over,
});
const write = (value) =>
	fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify(value));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

switch (mode) {
	case "fixture": {
		const source = path.resolve("fixtures/job-synthetic/stages", stage);
		const fixture = JSON.parse(
			fs.readFileSync(path.join(source, "result.json"), "utf8"),
		);
		for (const artifact of fixture.artifacts) {
			const target = path.join(dir, artifact.path);
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.copyFileSync(path.join(source, artifact.path), target);
		}
		write(fixture);
		break;
	}
	case "inspect-input":
		fs.copyFileSync(
			path.join(jobDir, "stages", "vitals", "result.json"),
			path.join(jobDir, "input-seen.json"),
		);
		write(result());
		break;
	case "ok":
		write(result());
		break;
	case "failed-result":
		write(result({ status: "failed", reason: "no_face", message: "顔なし" }));
		break;
	case "progress":
		console.log(JSON.stringify({ progress: 0.4, note: "途中" }));
		console.log("plain line");
		console.error("warn line");
		await sleep(400);
		write(result());
		break;
	case "crash":
		console.error("boom1");
		console.error("boom2");
		process.exit(1);
		break;
	case "silent-exit":
		process.exit(3);
		break;
	case "self-kill":
		process.kill(process.pid, "SIGKILL");
		await sleep(5000);
		break;
	case "nofile":
		break;
	case "broken":
		fs.writeFileSync(path.join(dir, "result.json"), "{not json");
		break;
	case "badschema":
		write({ foo: 1 });
		break;
	case "wrongstage":
		write(result({ stage: "report" }));
		break;
	case "hang":
		setInterval(() => {}, 1000);
		break;
	case "stubborn":
		process.on("SIGTERM", () => {});
		setInterval(() => {}, 1000);
		break;
	case "grandchild": {
		// パイプを持ったまま残る孫プロセス。親が終わってもパイプは閉じない。
		const grandchild = spawn(
			process.execPath,
			["-e", "setTimeout(() => {}, 3000)"],
			{ stdio: "inherit" },
		);
		grandchild.unref();
		write(result());
		break;
	}
	case "stderr-many":
		for (let index = 1; index <= 30; index++) console.error(`line ${index}`);
		process.exit(1);
		break;
	default:
		throw new Error(`unknown mode: ${mode}`);
}
