// Python 側（共通ライブラリと全段階）の検査: `bun run verify:python [--heavy]`
import fs from "node:fs";
import path from "node:path";
import { checkPython, report } from "./wp-check";
import { repoRoot } from "./wp-lib";

const heavy = process.argv.includes("--heavy");
const stages = fs
	.readdirSync(path.join(repoRoot, "workers", "stages"))
	.filter((name) =>
		fs.existsSync(
			path.join(repoRoot, "workers", "stages", name, "pyproject.toml"),
		),
	)
	.sort();
const projects = [
	"workers/common",
	...stages.map((name) => `workers/stages/${name}`),
];
const failed = projects.filter(
	(project) => !report(project, checkPython(project, heavy)),
);
console.log(
	failed.length === 0
		? "\nOK verify:python complete"
		: `\nFAIL verify:python: ${failed.join(", ")}`,
);
process.exit(failed.length === 0 ? 0 : 1);
