// 試験用の本物の SQLite（メモリ上）。マイグレーションを適用した AppDatabaseClient を返す。
// サービスの試験は DB を mock せず、これを使う（共通ルール）。
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { AppDatabase, AppDatabaseClient } from "../db";
import { createSingleWriterClient } from "../db/client";
import * as schema from "../db/schema";

const migrationsDir = path.resolve(import.meta.dirname, "../../drizzle");

export type TestDb = {
	client: AppDatabaseClient;
	/** 試験の準備と確認のための直接の入口（サービスの中では client を使う）。 */
	db: AppDatabase;
	close: () => void;
};

export function createTestDb(): TestDb {
	const sqlite = new Database(":memory:");
	sqlite.run("PRAGMA foreign_keys = ON;");
	const files = readdirSync(migrationsDir)
		.filter((name) => name.endsWith(".sql"))
		.sort();
	for (const file of files) {
		sqlite.exec(readFileSync(path.join(migrationsDir, file), "utf8"));
	}
	const db = drizzle(sqlite, { schema });
	return {
		client: { read: db, write: createSingleWriterClient(db) },
		db,
		close: () => sqlite.close(),
	};
}

export const TEST_OWNER_ID = "a1a1a1a1-a1a1-41a1-a1a1-a1a1a1a1a1a1";
export const OTHER_OWNER_ID = "b2b2b2b2-b2b2-42b2-b2b2-b2b2b2b2b2b2";

/** videos.owner_id の参照先になる利用者を入れる。 */
export async function insertTestUser(
	testDb: TestDb,
	id: string = TEST_OWNER_ID,
): Promise<string> {
	const now = new Date();
	await testDb.db.insert(schema.users).values({
		id,
		email: `${id}@example.com`,
		passwordHash: "x",
		displayName: "Test User",
		createdAt: now,
		updatedAt: now,
	});
	return id;
}
