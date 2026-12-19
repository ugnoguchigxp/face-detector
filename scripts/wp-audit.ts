// 所有範囲の監査: `bun scripts/wp-audit.ts [--wave N]`
// git の作業ツリーで変更されたファイルが、作業単位の範囲に収まっているかを調べる（親が関門で実行する）。
import { auditFiles, loadOwnership, parsePorcelain, run } from "./wp-lib";

const args = process.argv.slice(2);
const waveIndex = args.indexOf("--wave");
const wave = waveIndex >= 0 ? Number(args[waveIndex + 1]) : undefined;

const status = run("git", ["status", "--porcelain=v1", "-z", "-uall"], {
	capture: true,
});
if (status.status !== 0) {
	console.error(status.output);
	process.exit(2);
}
const result = auditFiles(parsePorcelain(status.output), loadOwnership(), wave);

for (const [id, files] of Object.entries(result.byPackage).sort()) {
	console.log(`${id}: ${files.length} files`);
}
const problems: [string, string[]][] = [
	["変更禁止（frozen）のファイルが変更されています", result.frozen],
	["どの作業単位の範囲にも入らないファイルが変更されています", result.unowned],
	[`第${wave}波ではない作業単位の範囲が変更されています`, result.otherWave],
];
let failed = false;
for (const [title, files] of problems) {
	if (files.length === 0) continue;
	failed = true;
	console.log(`\nFAIL ${title}:`);
	for (const file of files) console.log(`  ${file}`);
}
console.log(failed ? "\nFAIL wp-audit" : "\nOK wp-audit");
process.exit(failed ? 1 : 0);
