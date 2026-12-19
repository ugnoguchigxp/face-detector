// wp-check / wp-audit が共通で使う部分。docs/work-orders/ownership.json が正本。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const repoRoot = path.resolve(import.meta.dirname, "..");

export type WorkPackage = {
	wave: number;
	kind: "ts" | "python";
	project?: string;
	paths: string[];
};

export type Ownership = {
	frozen: string[];
	packages: Record<string, WorkPackage>;
};

export function loadOwnership(root: string = repoRoot): Ownership {
	return JSON.parse(
		fs.readFileSync(
			path.join(root, "docs", "work-orders", "ownership.json"),
			"utf8",
		),
	) as Ownership;
}

/** glob（`**`、`*` だけを使う）を正規表現にする。 */
export function globToRegExp(glob: string): RegExp {
	const escaped = glob
		.split("**")
		.map((part) =>
			part.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*"),
		)
		.join(".*");
	return new RegExp(`^${escaped}$`);
}

export function matchesAny(file: string, globs: readonly string[]): boolean {
	return globs.some((glob) => globToRegExp(glob).test(file));
}

/** ファイルを所有する作業単位の ID（重なりは無い前提だが、あれば全部返す）。 */
export function ownersOf(file: string, ownership: Ownership): string[] {
	return Object.entries(ownership.packages)
		.filter(([, pkg]) => matchesAny(file, pkg.paths))
		.map(([id]) => id);
}

export type AuditResult = {
	byPackage: Record<string, string[]>;
	unowned: string[];
	frozen: string[];
	otherWave: string[];
};

/** 変更されたファイルを、所有者ごとに分ける。 */
export function auditFiles(
	files: readonly string[],
	ownership: Ownership,
	wave?: number,
): AuditResult {
	const result: AuditResult = {
		byPackage: {},
		unowned: [],
		frozen: [],
		otherWave: [],
	};
	for (const file of files) {
		if (ownership.frozen.includes(file)) {
			result.frozen.push(file);
			continue;
		}
		const owners = ownersOf(file, ownership);
		if (owners.length === 0) {
			result.unowned.push(file);
			continue;
		}
		for (const id of owners) {
			if (wave !== undefined && ownership.packages[id].wave !== wave) {
				result.otherWave.push(file);
			} else {
				result.byPackage[id] = [...(result.byPackage[id] ?? []), file];
			}
		}
	}
	return result;
}

/**
 * `git status --porcelain=v1 -z` の出力から、変更・追加・削除されたファイルの一覧を取り出す。
 * 名前の変更は、新旧の両方を返す（他の範囲から持ち出した場合も検出するため）。
 */
export function parsePorcelain(output: string): string[] {
	const entries = output.split("\0");
	const files: string[] = [];
	for (let index = 0; index < entries.length; index += 1) {
		const entry = entries[index];
		if (entry.length <= 3) continue;
		files.push(entry.slice(3));
		if (entry[0] === "R" || entry[0] === "C") {
			index += 1;
			if (entry[0] === "R") files.push(entries[index]);
		}
	}
	return files;
}

/** 所有範囲の中の、実在するファイル（frozen と、依存物・生成物を除く）。 */
export function listOwnedFiles(
	pkg: WorkPackage,
	ownership: Ownership,
	root: string = repoRoot,
): string[] {
	const files = new Set<string>();
	for (const glob of pkg.paths) {
		const base = glob.split("*")[0];
		const start = path.join(
			root,
			base.endsWith("/") ? base : path.dirname(base),
		);
		if (!fs.existsSync(start)) continue;
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				if (
					[".venv", "node_modules", "__pycache__"].includes(entry.name) ||
					entry.name.startsWith(".")
				) {
					continue;
				}
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else {
					const relative = path.relative(root, full).split(path.sep).join("/");
					if (
						globToRegExp(glob).test(relative) &&
						!ownership.frozen.includes(relative)
					) {
						files.add(relative);
					}
				}
			}
		};
		walk(start);
	}
	return [...files].sort();
}

/** tsc の出力のうち、対象のファイルに関する行だけを返す。 */
export function filterTscOutput(
	output: string,
	files: readonly string[],
): string[] {
	const owned = new Set(files);
	return output.split("\n").filter((line) => {
		const match = /^([^(\s][^(]*)\(\d+,\d+\): error/.exec(line);
		return match ? owned.has(match[1]) : false;
	});
}

export function run(
	command: string,
	args: string[],
	options: { cwd?: string; capture?: boolean } = {},
): { status: number; output: string } {
	const result = spawnSync(command, args, {
		cwd: options.cwd ?? repoRoot,
		encoding: "utf8",
		stdio: options.capture ? "pipe" : "inherit",
		maxBuffer: 64 * 1024 * 1024,
	});
	return {
		status: result.status ?? 1,
		output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
	};
}
