// 作業単位の検査: `bun scripts/wp-check.ts <ID> [--heavy]`
// 自分の所有範囲（docs/work-orders/ownership.json）だけを検査する。
// 他の作業単位が作業中のファイルの誤りには影響されない。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	filterTscOutput,
	listOwnedFiles,
	loadOwnership,
	type Ownership,
	repoRoot,
	run,
	type WorkPackage,
} from "./wp-lib";

const TS_COVERAGE = 95;
const PYTHON_COVERAGE = 90;

type Step = { name: string; ok: boolean; detail?: string };

function isSource(file: string): boolean {
	return (
		/\.(ts|tsx)$/.test(file) &&
		!/\.test\.(ts|tsx)$/.test(file) &&
		!/\.browser\.(ts|tsx)$/.test(file) &&
		!file.endsWith("/types.ts")
	);
}

function checkTs(id: string, pkg: WorkPackage, ownership: Ownership): Step[] {
	const files = listOwnedFiles(pkg, ownership);
	const code = files.filter((file) => /\.(ts|tsx|css|json)$/.test(file));
	if (code.length === 0) {
		return [{ name: "files", ok: false, detail: "対象のファイルがありません" }];
	}
	const steps: Step[] = [];

	const biome = run("bunx", ["biome", "check", ...code]);
	steps.push({ name: "biome", ok: biome.status === 0 });

	const tsc = run("bunx", ["tsc", "--noEmit", "--pretty", "false"], {
		capture: true,
	});
	const errors = filterTscOutput(tsc.output, files);
	if (errors.length > 0) console.log(errors.join("\n"));
	const elsewhere =
		tsc.output.split("\n").filter((line) => line.includes("): error")).length -
		errors.length;
	steps.push({
		name: "typecheck",
		ok: errors.length === 0,
		detail:
			elsewhere > 0
				? `範囲外に ${elsewhere} 件の型エラー（他の作業単位の作業中の可能性。自分では直さない）`
				: undefined,
	});

	const tests = files.filter((file) => /\.test\.(ts|tsx)$/.test(file));
	const sources = files.filter(isSource);
	if (tests.length === 0) {
		steps.push({ name: "test", ok: false, detail: "試験がありません" });
		return steps;
	}
	const vitest = run("bunx", [
		"vitest",
		"run",
		...tests,
		"--coverage",
		"--coverage.reporter=text",
		// 同時に走る他の作業単位と、出力先が重ならないようにする。
		`--coverage.reportsDirectory=${path.join(os.tmpdir(), `face-detector-coverage-${id}`)}`,
		...sources.map((file) => `--coverage.include=${file}`),
		...["lines", "functions", "branches", "statements"].map(
			(key) => `--coverage.thresholds.${key}=${TS_COVERAGE}`,
		),
	]);
	steps.push({
		name: `test + coverage ${TS_COVERAGE}%`,
		ok: vitest.status === 0,
	});
	return steps;
}

/** ロックを作ったプロセスがもう居ない（中断された）場合に true。 */
function heavyLockIsStale(lock: string): boolean {
	try {
		process.kill(Number(fs.readFileSync(path.join(lock, "pid"), "utf8")), 0);
		return false;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ESRCH";
	}
}

function withHeavyLock<T>(action: () => T): T {
	// 重いモデルの試験を、同じ PC の中で同時に1つだけにする。
	const lock = path.join(os.tmpdir(), "face-detector-wp-check-heavy.lock");
	const startedAt = Date.now();
	for (;;) {
		try {
			fs.mkdirSync(lock);
			fs.writeFileSync(path.join(lock, "pid"), String(process.pid));
			break;
		} catch {
			if (heavyLockIsStale(lock)) {
				fs.rmSync(lock, { recursive: true, force: true });
				continue;
			}
			if (Date.now() - startedAt > 60 * 60 * 1000) {
				throw new Error(`heavy lock is held for too long: ${lock}`);
			}
			console.log("他の重い試験が終わるのを待っています…");
			Bun.sleepSync(5000);
		}
	}
	try {
		return action();
	} finally {
		fs.rmSync(lock, { recursive: true, force: true });
	}
}

export function checkPython(project: string, heavy: boolean): Step[] {
	const cwd = path.join(repoRoot, project);
	const moduleName = `fd_${path.basename(project)}`;
	const uv = (...args: string[]) => run("uv", ["run", "-q", ...args], { cwd });
	const steps: Step[] = [
		{ name: "ruff check", ok: uv("ruff", "check", ".").status === 0 },
		{
			name: "ruff format",
			ok: uv("ruff", "format", "--check", ".").status === 0,
		},
		{
			name: `pytest + coverage ${PYTHON_COVERAGE}%`,
			ok:
				uv(
					"pytest",
					"-q",
					"-m",
					"not heavy",
					`--cov=${moduleName}`,
					"--cov-branch",
					"--cov-report=term-missing",
					`--cov-fail-under=${PYTHON_COVERAGE}`,
				).status === 0,
		},
	];
	if (heavy) {
		const status = withHeavyLock(
			() => uv("pytest", "-q", "-m", "heavy", "--no-cov").status,
		);
		// 5 = 該当する試験が無い。
		steps.push({ name: "pytest (heavy)", ok: status === 0 || status === 5 });
	}
	return steps;
}

export function report(id: string, steps: Step[]): boolean {
	console.log(`\n== ${id} ==`);
	for (const step of steps) {
		console.log(
			`${step.ok ? "OK  " : "FAIL"} ${step.name}${step.detail ? ` — ${step.detail}` : ""}`,
		);
	}
	const ok = steps.every((step) => step.ok);
	console.log(ok ? `OK ${id}: wp-check passed` : `FAIL ${id}: wp-check failed`);
	return ok;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const id = args.find((arg) => !arg.startsWith("--"));
	const ownership = loadOwnership();
	const pkg = id ? ownership.packages[id] : undefined;
	if (!id || !pkg) {
		console.error(
			`使い方: bun scripts/wp-check.ts <ID> [--heavy]\nID: ${Object.keys(ownership.packages).join(" ")}`,
		);
		process.exit(2);
	}
	const steps =
		pkg.kind === "python" && pkg.project
			? checkPython(pkg.project, args.includes("--heavy"))
			: checkTs(id, pkg, ownership);
	process.exit(report(id, steps) ? 0 : 1);
}
