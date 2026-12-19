// Vitest（Node で動く）の中でだけ `bun:sqlite` の代わりに読み込まれる（vitest.config.ts の alias）。
// drizzle の bun-sqlite ドライバが使う範囲を `node:sqlite` で満たす。本番のコードはこのファイルを読まない。
import { DatabaseSync, type StatementSync } from "node:sqlite";

type Param = null | number | bigint | string | Uint8Array;

class Statement {
	constructor(
		private readonly objects: StatementSync,
		private readonly arrays: StatementSync,
	) {}

	run(...params: Param[]) {
		return this.objects.run(...params);
	}

	all(...params: Param[]) {
		return this.objects.all(...params);
	}

	get(...params: Param[]) {
		return this.objects.get(...params) ?? null;
	}

	values(...params: Param[]) {
		return this.arrays.all(...params) as unknown as unknown[][];
	}
}

type TransactionBehavior = "deferred" | "immediate" | "exclusive";

export class Database {
	private readonly db: DatabaseSync;

	constructor(filename = ":memory:", options: { readonly?: boolean } = {}) {
		this.db = new DatabaseSync(filename, { readOnly: options.readonly });
	}

	exec(sql: string) {
		this.db.exec(sql);
	}

	run(sql: string, ...params: Param[]) {
		if (params.length === 0) {
			// 複数の文を含められるように exec を使い、変更件数は SQLite に聞く。
			this.db.exec(sql);
			return this.db
				.prepare(
					"SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid",
				)
				.get() as { changes: number; lastInsertRowid: number };
		}
		return this.db.prepare(sql).run(...params);
	}

	prepare(sql: string) {
		const arrays = this.db.prepare(sql);
		arrays.setReturnArrays(true);
		return new Statement(this.db.prepare(sql), arrays);
	}

	query(sql: string) {
		return this.prepare(sql);
	}

	transaction<T>(fn: () => T) {
		const runWith = (behavior: TransactionBehavior) => () => {
			this.db.exec(`BEGIN ${behavior.toUpperCase()}`);
			try {
				const result = fn();
				this.db.exec("COMMIT");
				return result;
			} catch (error) {
				this.db.exec("ROLLBACK");
				throw error;
			}
		};
		return Object.assign(runWith("deferred"), {
			deferred: runWith("deferred"),
			immediate: runWith("immediate"),
			exclusive: runWith("exclusive"),
		});
	}

	close() {
		this.db.close();
	}
}
