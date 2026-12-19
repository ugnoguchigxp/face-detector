import path from "node:path";
import { defineConfig } from "vitest/config";

// Vitest は Node で動くため、`bun:sqlite` を node:sqlite による代替に差し替える（試験の中だけ）。
const bunSqliteForNode = path.resolve("api/test/bun-sqlite-node.ts");

// vite.config.ts / tsconfig.json と同じ別名。
const alias = {
	"@": path.resolve("web/src"),
	"@web": path.resolve("web/src"),
	"@api": path.resolve("api"),
	"@shared": path.resolve("shared"),
};

export default defineConfig({
	test: {
		projects: [
			{
				resolve: { alias: { ...alias, "bun:sqlite": bunSqliteForNode } },
				test: {
					name: "node",
					// drizzle の中の `bun:sqlite` にも alias を効かせる。
					server: { deps: { inline: [/drizzle-orm/] } },
					environment: "node",
					include: [
						"api/**/*.test.ts",
						"web/**/*.test.ts",
						"shared/**/*.test.ts",
						"scripts/**/*.test.ts",
						"workers/**/*.test.ts",
					],
				},
			},
			{
				resolve: { alias },
				test: {
					name: "web",
					environment: "jsdom",
					include: ["web/**/*.test.tsx"],
					setupFiles: ["web/test/setup.ts"],
				},
			},
		],
		coverage: {
			provider: "v8",
			reporter: ["text", "html"],
			include: [
				"api/**/*.ts",
				"shared/**/*.ts",
				"web/src/**/*.{ts,tsx}",
				"workers/**/*.ts",
			],
			exclude: [
				"**/*.test.{ts,tsx}",
				"**/*.browser.{ts,tsx}",
				"**/types.ts",
				"api/test/**",
				"workers/**/.venv/**",
			],
			thresholds: {
				lines: 95,
				functions: 95,
				branches: 95,
				statements: 95,
			},
		},
	},
});
