import { startRunner } from "./runner";

// `bun run worker` の入口。判断は runner.ts に置く。
if (import.meta.main) {
	await startRunner({
		env: process.env,
		fetch,
		processLike: process,
		log: console.error,
	});
}
