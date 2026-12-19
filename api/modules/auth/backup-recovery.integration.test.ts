import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("migrates existing sessions, restores the database, and serves valid auth responses", () => {
	const directory = mkdtempSync(path.join(tmpdir(), "hono-auth-recovery-"));
	try {
		const result = spawnSync(
			"bun",
			[
				"-e",
				`
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { readAppEnv } from "./api/app/env.ts";
import { createDbRuntime } from "./api/db/index.ts";
import { runSqliteMigrations } from "./api/db/migrate-sqlite.ts";
import { AuthService } from "./api/modules/auth/auth.service.ts";
import { backupDatabase, restoreDatabase } from "./scripts/db-snapshot.ts";
import { authResponseSchema, logoutResponseSchema } from "./shared/schemas/auth.schema.ts";
import { protectedProfileResponseSchema } from "./shared/schemas/protected.schema.ts";

const sourceMigrations = path.resolve("drizzle");
const directory = process.env.RECOVERY_TEST_DIR;
assert.ok(directory);
process.chdir(directory);
mkdirSync("drizzle");
const copyMigration = (name) => copyFileSync(path.join(sourceMigrations, name), path.join("drizzle", name));
const legacyMigrations = ["0001_auth.sql", "0002_refresh_token_reuse_detection.sql"];
for (const name of legacyMigrations) copyMigration(name);
const env = readAppEnv();
assert.equal((await runSqliteMigrations(env)).applied, 2);
const source = createDbRuntime(env);
const credentials = { email: "recovery@example.com", password: "recovery-test-password-2026" };
const authService = new AuthService(source.client, env);
const user = await authService.createAdmin({ ...credentials, displayName: "Recovered User" });
const session = await authService.login(credentials);

const db = new Database(env.databaseUrl);
const uniqueIndexes = (table, column) => db.query(
 "SELECT il.name FROM pragma_index_list(?) il JOIN pragma_index_info(il.name) ii WHERE il.[unique] AND ii.name = ?"
).all(table, column).map((row) => row.name);
const tables = [["users", "email"], ["refresh_tokens", "token"]];
const beforeUsers = db.query("SELECT * FROM users").all();
const beforeTokens = db.query("SELECT * FROM refresh_tokens").all();
assert.equal(beforeUsers.length, 1);
assert.equal(beforeTokens.length, 1);
for (const [table, column] of tables) assert.equal(uniqueIndexes(table, column).length, 2);
for (const name of readdirSync(sourceMigrations).filter((name) => name.endsWith(".sql") && !legacyMigrations.includes(name))) copyMigration(name);
const upgrade = await runSqliteMigrations(env);
assert.equal(upgrade.skipped, 2);
assert.ok(upgrade.applied >= 1);
for (const [table, column] of tables) {
 const indexes = uniqueIndexes(table, column);
 assert.equal(indexes.length, 1);
 const plan = db.query("EXPLAIN QUERY PLAN SELECT * FROM " + table + " WHERE " + column + " = ?").all("unused");
 assert.ok(plan.some((row) => row.detail.includes("INDEX " + indexes[0])));
}
assert.deepEqual(db.query("SELECT * FROM users").all(), beforeUsers);
assert.deepEqual(db.query("SELECT * FROM refresh_tokens").all(), beforeTokens);
assert.throws(() => db.run("INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at) SELECT 'duplicate', email, password_hash, display_name, created_at, updated_at FROM users"), /UNIQUE/);
assert.throws(() => db.run("INSERT INTO refresh_tokens (id, token, user_id, expires_at, created_at) SELECT 'duplicate', token, user_id, expires_at, created_at FROM refresh_tokens"), /UNIQUE/);
assert.deepEqual(db.query("PRAGMA foreign_key_check").all(), []);
db.close();

const snapshot = path.join(directory, "backup.sqlite");
const restored = path.join(directory, "restored.sqlite");
await backupDatabase(env.databaseUrl, snapshot);
await source.close();
await restoreDatabase(snapshot, restored);
process.env.DATABASE_URL = restored;
await runSqliteMigrations(readAppEnv());
const { default: app, getAppRuntime } = await import("./api/app/hono.ts");
try {
 assert.equal((await app.request("/api/ready")).status, 200);
 const renewed = await app.request("http://localhost:5173/api/auth/refresh", {
  method: "POST",
  headers: { Origin: "http://localhost:5173", Cookie: "refresh_token=" + session.refreshToken },
 });
 assert.equal(renewed.status, 200);
 assert.equal(authResponseSchema.parse(await renewed.json()).user.id, user.id);
 const response = await app.request("http://localhost:5173/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify(credentials) });
 assert.equal(response.status, 200);
 const expectedUser = authResponseSchema.parse(await response.json()).user;
 assert.equal(expectedUser.id, user.id);
 const cookies = response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
 const me = await app.request("/api/auth/me", { headers: { Cookie: cookies } });
 assert.equal(me.status, 200);
 assert.deepEqual(authResponseSchema.parse(await me.json()).user, expectedUser);
 const profile = await app.request("/api/protected/profile", { headers: { Cookie: cookies } });
 assert.equal(profile.status, 200);
 assert.deepEqual(protectedProfileResponseSchema.parse(await profile.json()).profile, { email: credentials.email, role: "admin" });
 const logout = await app.request("http://localhost:5173/api/auth/logout", { method: "POST", headers: { Origin: "http://localhost:5173", Cookie: cookies } });
 assert.equal(logout.status, 200);
 assert.deepEqual(logoutResponseSchema.parse(await logout.json()), { ok: true });
} finally { await (await getAppRuntime()).dbRuntime.close(); }
`,
			],
			{
				encoding: "utf8",
				env: {
					...process.env,
					NODE_ENV: "test",
					DATABASE_URL: path.join(directory, "source.sqlite"),
					RECOVERY_TEST_DIR: directory,
					JWT_SECRET: "hono-recovery-test-secret-32-characters",
					APP_URL: "http://localhost:5173",
					CORS_ORIGINS: "http://localhost:5173",
					AUTH_COOKIE_SECURE: "false",
				},
				timeout: 10_000,
			},
		);
		expect(result.status, result.stderr).toBe(0);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
