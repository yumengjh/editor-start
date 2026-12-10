import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { SqlExecutor } from "./sql.js";

/** Wrap a DatabaseSync connection. Run queries through this executor while it owns the connection. */
export function nodeSqliteExecutor(db: DatabaseSync): SqlExecutor {
	const context = new AsyncLocalStorage<{ open: boolean }>();
	let pending = Promise.resolve();

	function enqueue<T>(run: () => T | Promise<T>): Promise<T> {
		const result = pending.then(run);
		pending = result.then(
			() => {},
			() => {},
		);
		return result;
	}

	function query<T>(sql: string, params: unknown[]): T[] {
		return db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
	}

	return {
		async query<T = Record<string, unknown>>(
			sql: string,
			params: unknown[],
		): Promise<T[]> {
			if (context.getStore()?.open)
				throw new Error("Use the transaction's query method");
			return enqueue(() => query<T>(sql, params));
		},

		async transaction<T>(
			fn: (tx: Pick<SqlExecutor, "query">) => Promise<T>,
		): Promise<T> {
			if (context.getStore()?.open)
				throw new Error("Nested SQLite transactions are unsupported");
			return enqueue(async () => {
				db.exec("BEGIN IMMEDIATE");
				const state = { open: true };
				try {
					const result = await context.run(state, () =>
						fn({
							async query<R = Record<string, unknown>>(
								sql: string,
								params: unknown[],
							): Promise<R[]> {
								if (!state.open)
									throw new Error("SQLite transaction is closed");
								return query<R>(sql, params);
							},
						}),
					);
					db.exec("COMMIT");
					return result;
				} catch (error) {
					try {
						db.exec("ROLLBACK");
					} catch (rollbackError) {
						throw new AggregateError(
							[error, rollbackError],
							"SQLite transaction and rollback failed",
						);
					}
					throw error;
				} finally {
					state.open = false;
				}
			});
		},
	};
}
