import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("rejects orphaned data atomically and preserves children during parent-table rebuilds", () => {
	const root = mkdtempSync(path.join(tmpdir(), "hono-migration-integrity-"));
	try {
		const result = spawnSync(
			"bun",
			[
				"-e",
				`
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { runSqliteMigrations } from ${JSON.stringify(path.resolve("api/db/migrate-sqlite.ts"))};
const env = { databaseUrl: process.cwd() + "/integrity.sqlite" };
mkdirSync("drizzle");
writeFileSync("drizzle/0001_init.sql", \`
CREATE TABLE parent (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) ON DELETE CASCADE);
INSERT INTO parent VALUES (1, 'preserved');
INSERT INTO child VALUES (1, 1);
\`);
await runSqliteMigrations(env);
const db = new Database(env.databaseUrl);
writeFileSync("drizzle/0002_change.sql", "INSERT INTO child VALUES (2, 999);");
await assert.rejects(runSqliteMigrations(env), /Foreign key violations/);
assert.equal(db.query("SELECT COUNT(*) AS n FROM child").get().n, 1);
assert.equal(db.query("SELECT COUNT(*) AS n FROM hono_standard_schema_migrations").get().n, 1);
// This is the table-rebuild sequence emitted by Drizzle for SQLite.
writeFileSync("drizzle/0002_change.sql", \`
PRAGMA foreign_keys=OFF;
CREATE TABLE __new_parent (id INTEGER PRIMARY KEY, value TEXT NOT NULL, note TEXT);
INSERT INTO __new_parent (id, value) SELECT id, value FROM parent;
DROP TABLE parent;
ALTER TABLE __new_parent RENAME TO parent;
PRAGMA foreign_keys=ON;
\`);
await runSqliteMigrations(env);
assert.deepEqual(db.query("SELECT * FROM parent").all(), [{id: 1, value: 'preserved', note: null}]);
assert.deepEqual(db.query("SELECT * FROM child").all(), [{id: 1, parent_id: 1}]);
assert.deepEqual(db.query("PRAGMA foreign_key_check").all(), []);
assert.equal((await runSqliteMigrations(env)).skipped, 2);
db.run("PRAGMA foreign_keys=OFF");
db.run("INSERT INTO child VALUES (3, 999)");
await assert.rejects(runSqliteMigrations(env), /existing database/);
db.close();
`,
			],
			{ cwd: root, encoding: "utf8", env: process.env },
		);
		expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 15_000);

it("adds a nullable speaker confirmation without changing existing jobs or stages", () => {
	const root = mkdtempSync(path.join(tmpdir(), "face-speaker-migration-"));
	try {
		const result = spawnSync(
			"bun",
			[
				"-e",
				`
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { Database } from "bun:sqlite";
import { runSqliteMigrations } from ${JSON.stringify(path.resolve("api/db/migrate-sqlite.ts"))};
const source = ${JSON.stringify(path.resolve("drizzle"))};
const migration = "0005_single_speaker_confirmation.sql";
const env = { databaseUrl: process.cwd() + "/legacy.sqlite" };
mkdirSync("drizzle");
for (const file of readdirSync(source).filter(name => /^000[0-4].*\\.sql$/.test(name))) {
 copyFileSync(source + "/" + file, "drizzle/" + file);
}
await runSqliteMigrations(env);
const db = new Database(env.databaseUrl);
db.run("PRAGMA foreign_keys = ON");
db.run("INSERT INTO users (id, display_name, email, password_hash, created_at, updated_at) VALUES ('u', 'Tester', 'u@example.com', 'test', 1, 1)");
db.run("INSERT INTO videos VALUES ('v', 'u', 'a.mp4', 'mp4', 'video/mp4', 1, 'x', 10, 30, 640, 480, 1, 1)");
db.run("INSERT INTO consents (id, video_id, owner_id, policy_version, scopes, method, granted_at) VALUES ('c', 'v', 'u', '2026-12-v1', ?, 'self', 1)", [JSON.stringify(["speech"])]);
db.run("INSERT INTO analysis_jobs (id, video_id, owner_id, consent_id, scopes, language, status, created_at) VALUES ('j', 'v', 'u', 'c', ?, 'auto', 'queued', 1)", [JSON.stringify(["speech"])]);
db.run("INSERT INTO job_stages (job_id, stage, position, status) VALUES ('j', 'prepare', 0, 'pending')");
copyFileSync(source + "/" + migration, "drizzle/" + migration);
await runSqliteMigrations(env);
assert.deepEqual(db.query("SELECT status, single_speaker_confirmed_at FROM analysis_jobs WHERE id = 'j'").get(), {
 status: "queued", single_speaker_confirmed_at: null
});
assert.deepEqual(db.query("SELECT job_id, stage, status FROM job_stages").all(), [
 { job_id: "j", stage: "prepare", status: "pending" }
]);
db.run("UPDATE analysis_jobs SET single_speaker_confirmed_at = 2 WHERE id = 'j'");
db.run("DELETE FROM videos WHERE id = 'v'");
assert.equal(db.query("SELECT id FROM analysis_jobs WHERE id = 'j'").get(), null);
assert.deepEqual(db.query("PRAGMA foreign_key_check").all(), []);
db.close();
`,
			],
			{ cwd: root, encoding: "utf8", env: process.env },
		);
		expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 15_000);
