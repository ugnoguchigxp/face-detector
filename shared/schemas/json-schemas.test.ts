import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGeneratedFiles, serializeGeneratedFile } from "./json-schemas";

const generatedDir = path.resolve(import.meta.dirname, "../generated");

describe("generated contract files", () => {
	const files = buildGeneratedFiles();

	it.each(Object.keys(files))("%s is up to date", (name) => {
		const onDisk = fs.readFileSync(path.join(generatedDir, name), "utf8");
		// 落ちたら `bun scripts/gen-schemas.ts` を実行する。
		expect(onDisk).toBe(serializeGeneratedFile(files[name]));
	});

	it("has no stray files", () => {
		expect(fs.readdirSync(generatedDir).sort()).toEqual(
			Object.keys(files).sort(),
		);
	});
});
