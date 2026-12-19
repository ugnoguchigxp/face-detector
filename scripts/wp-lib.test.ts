import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	auditFiles,
	filterTscOutput,
	globToRegExp,
	listOwnedFiles,
	loadOwnership,
	matchesAny,
	ownersOf,
	parsePorcelain,
} from "./wp-lib";

const ownership = loadOwnership();

describe("ownership", () => {
	it("gives every path pattern to exactly one package", () => {
		const samples = Object.entries(ownership.packages).flatMap(([id, pkg]) =>
			pkg.paths.map((glob) => ({
				id,
				file: glob.replace("**", "nested/file.ts").replace("*", ".tsx"),
			})),
		);
		for (const { id, file } of samples) {
			expect(ownersOf(file, ownership), file).toEqual([id]);
		}
	});

	it("covers both waves and keeps frozen files inside owned scopes", () => {
		const waves = Object.values(ownership.packages).map((pkg) => pkg.wave);
		expect(waves.filter((wave) => wave === 1)).toHaveLength(10);
		expect(waves.filter((wave) => wave === 2)).toHaveLength(11);
		for (const file of ownership.frozen) {
			expect(fs.existsSync(file), file).toBe(true);
			expect(ownersOf(file, ownership), file).toHaveLength(1);
		}
		for (const pkg of Object.values(ownership.packages)) {
			if (pkg.kind === "python") {
				expect(fs.existsSync(`${pkg.project}/pyproject.toml`)).toBe(true);
			}
		}
	});

	it("matches globs", () => {
		expect(globToRegExp("a/**").test("a/b/c.ts")).toBe(true);
		expect(globToRegExp("a/**").test("ab/c.ts")).toBe(false);
		expect(
			globToRegExp("web/src/views/videos-view*").test(
				"web/src/views/videos-view.test.tsx",
			),
		).toBe(true);
		expect(
			globToRegExp("web/src/views/videos-view*").test(
				"web/src/views/videos-view/x.ts",
			),
		).toBe(false);
		expect(
			matchesAny(
				"api/routes/videos.route.test.ts",
				ownership.packages.A1.paths,
			),
		).toBe(true);
		expect(
			matchesAny("api/routes/videos.route.ts", ownership.packages.A1.paths),
		).toBe(false);
	});
});

describe("audit", () => {
	it("separates owned, unowned, frozen, and other-wave files", () => {
		const result = auditFiles(
			[
				"api/modules/media/service.ts",
				"api/modules/media/types.ts",
				"api/app/hono.ts",
				"workers/stages/vitals/src/fd_vitals/pos.py",
				"web/src/domains/consent/consent-panel.tsx",
			],
			ownership,
			1,
		);
		expect(result.byPackage).toEqual({
			A1: ["api/modules/media/service.ts"],
			U2: ["web/src/domains/consent/consent-panel.tsx"],
		});
		expect(result.frozen).toEqual(["api/modules/media/types.ts"]);
		expect(result.unowned).toEqual(["api/app/hono.ts"]);
		expect(result.otherWave).toEqual([
			"workers/stages/vitals/src/fd_vitals/pos.py",
		]);
		expect(
			auditFiles(["workers/stages/vitals/a.py"], ownership).byPackage,
		).toEqual({
			P2: ["workers/stages/vitals/a.py"],
		});
	});

	it("parses git status output", () => {
		expect(
			parsePorcelain(
				" M api/app/hono.ts\0?? web/src/新しい file.ts\0R  new.ts\0old.ts\0C  copy.ts\0origin.ts\0 D gone.ts\0",
			),
		).toEqual([
			"api/app/hono.ts",
			"web/src/新しい file.ts",
			"new.ts",
			"old.ts",
			"copy.ts",
			"gone.ts",
		]);
		expect(globToRegExp("a?.ts").test("a?.ts")).toBe(true);
		expect(globToRegExp("a?.ts").test("ab.ts")).toBe(false);
	});
});

describe("wp-check helpers", () => {
	it("lists owned files without frozen files and dependencies", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "fd-wp-"));
		const write = (file: string) => {
			fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
			fs.writeFileSync(path.join(root, file), "");
		};
		write("api/modules/media/index.ts");
		write("api/modules/media/types.ts");
		write("api/modules/media/nested/store.ts");
		write("api/modules/media/.venv/x.ts");
		write("api/routes/videos.route.test.ts");
		write("api/routes/videos.route.ts");
		expect(listOwnedFiles(ownership.packages.A1, ownership, root)).toEqual([
			"api/modules/media/index.ts",
			"api/modules/media/nested/store.ts",
			"api/routes/videos.route.test.ts",
		]);
		expect(listOwnedFiles(ownership.packages.R1, ownership, root)).toEqual([]);
		fs.rmSync(root, { recursive: true, force: true });
	});

	it("keeps only type errors in owned files", () => {
		const output = [
			"api/modules/media/index.ts(3,1): error TS2322: x",
			"api/modules/consent/index.ts(9,2): error TS2322: y",
			"  continuation line",
		].join("\n");
		expect(filterTscOutput(output, ["api/modules/media/index.ts"])).toEqual([
			"api/modules/media/index.ts(3,1): error TS2322: x",
		]);
	});
});
