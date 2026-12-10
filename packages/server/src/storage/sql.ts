import type { KVStore } from "@yumg/yueditor/versions";
import type { DocStore, StoredBlock } from "../types.js";
import type { VersionsOptions } from "../versions.js";

export interface SqlExecutor {
	/** Run a statement and return its rows, including rows from RETURNING. */
	query<T = Record<string, unknown>>(
		sql: string,
		params: unknown[],
	): Promise<T[]>;
	/**
	 * Run fn in one transaction. Use tx for all queries inside fn.
	 * Use BEGIN IMMEDIATE for SQLite and READ COMMITTED for PostgreSQL.
	 */
	transaction<T>(
		fn: (tx: Pick<SqlExecutor, "query">) => Promise<T>,
	): Promise<T>;
}

export type SqlDialect = "sqlite" | "postgres";

type SqlQuery = Pick<SqlExecutor, "query">;
type SqlInteger = number | bigint | string;
type HeadRow = { rev: SqlInteger; horizon: SqlInteger; updated_at: SqlInteger };
type BlockRow = {
	id: string;
	key: string;
	block: string | null;
	hash: string | null;
} & Pick<HeadRow, "rev" | "updated_at">;
type PushRow = {
	push_id: string;
	digest: string;
	at: SqlInteger;
	response: string;
};

function tableNames(dialect: SqlDialect, prefix = "yueditor_") {
	if (/[^a-zA-Z0-9_]/.test(prefix)) {
		throw new Error(
			"SQL table prefix must contain only ASCII letters, digits, and underscores",
		);
	}
	function name(suffix: string) {
		const identifier = prefix + suffix;
		if (dialect === "postgres" && identifier.length > 63) {
			throw new Error(
				"SQL table prefix is too long for PostgreSQL identifiers",
			);
		}
		return `"${identifier}"`;
	}
	return {
		heads: name("heads"),
		blocks: name("blocks"),
		pushes: name("pushes"),
		byKey: name("blocks_by_key"),
		byRev: name("blocks_by_rev"),
		kv: name("kv"),
	};
}

/** SQL statements for the host's migration tool. table is an optional name prefix. */
export function schemaSql(dialect: SqlDialect, table?: string): string[] {
	const { heads, blocks, pushes, byKey, byRev, kv } = tableNames(
		dialect,
		table,
	);
	const text = dialect === "postgres" ? 'TEXT COLLATE "C"' : "TEXT";
	return [
		`CREATE TABLE IF NOT EXISTS ${heads} (doc_id ${text} NOT NULL PRIMARY KEY, rev BIGINT NOT NULL, horizon BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS ${blocks} (doc_id ${text} NOT NULL, id ${text} NOT NULL, key ${text} NOT NULL, block TEXT, hash TEXT, rev BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY (doc_id, id))`,
		`CREATE INDEX IF NOT EXISTS ${byKey} ON ${blocks} (doc_id, key, id)`,
		`CREATE INDEX IF NOT EXISTS ${byRev} ON ${blocks} (doc_id, rev)`,
		`CREATE TABLE IF NOT EXISTS ${pushes} (doc_id ${text} NOT NULL, push_id ${text} NOT NULL, digest TEXT NOT NULL, at BIGINT NOT NULL, response TEXT NOT NULL, PRIMARY KEY (doc_id, push_id))`,
		`CREATE TABLE IF NOT EXISTS ${kv} (doc_id ${text} NOT NULL, store ${text} NOT NULL, key ${text} NOT NULL, value TEXT NOT NULL, PRIMARY KEY (doc_id, store, key))`,
	];
}

export async function migrate(
	executor: SqlExecutor,
	dialect: SqlDialect,
	table?: string,
): Promise<void> {
	const statements = schemaSql(dialect, table);
	await executor.transaction(async (tx) => {
		for (const sql of statements) await tx.query(sql, []);
	});
}

function decodeBlock(row: BlockRow): StoredBlock {
	return {
		id: row.id,
		key: row.key,
		block: row.block === null ? null : JSON.parse(row.block),
		hash: row.hash,
		rev: Number(row.rev),
		updatedAt: Number(row.updated_at),
	};
}

export function createSqlStorage({
	executor,
	dialect,
	table,
}: {
	executor: SqlExecutor;
	dialect: SqlDialect;
	table?: string;
}): DocStore {
	const { heads, blocks, pushes } = tableNames(dialect, table);
	const blockColumns = "id, key, block, hash, rev, updated_at";
	const lockHead = dialect === "postgres" ? " FOR UPDATE" : "";

	function run<T = Record<string, unknown>>(
		db: SqlQuery,
		build: (bind: (value: unknown) => string) => string,
	): Promise<T[]> {
		const params: unknown[] = [];
		const sql = build((value) => {
			params.push(value);
			return dialect === "sqlite" ? "?" : `$${params.length}`;
		});
		return db.query<T>(sql, params);
	}

	return {
		async head(docId) {
			const [row] = await run<HeadRow>(
				executor,
				(bind) =>
					`SELECT rev, horizon, updated_at FROM ${heads} WHERE doc_id = ${bind(docId)}`,
			);
			return row
				? {
						rev: Number(row.rev),
						horizon: Number(row.horizon),
						updatedAt: Number(row.updated_at),
					}
				: null;
		},

		async blocks(docId, ids) {
			const uniqueIds = [...new Set(ids)];
			const result: StoredBlock[] = [];
			for (let start = 0; start < uniqueIds.length; start += 500) {
				const batch = uniqueIds.slice(start, start + 500);
				const rows = await run<BlockRow>(
					executor,
					(bind) =>
						`SELECT ${blockColumns} FROM ${blocks} WHERE doc_id = ${bind(docId)} AND id IN (${batch.map(bind).join(", ")})`,
				);
				for (const row of rows) result.push(decodeBlock(row));
			}
			return result;
		},

		async scan(docId, { sinceRev, upToRev, after, includeDeleted, limit }) {
			const rows = await run<BlockRow>(executor, (bind) => {
				const where = [`doc_id = ${bind(docId)}`, `rev > ${bind(sinceRev)}`];
				if (upToRev !== null) where.push(`rev <= ${bind(upToRev)}`);
				if (after) {
					where.push(
						`(key > ${bind(after.key)} OR (key = ${bind(after.key)} AND id > ${bind(after.id)}))`,
					);
				}
				if (!includeDeleted) where.push("block IS NOT NULL");
				return `SELECT ${blockColumns} FROM ${blocks} WHERE ${where.join(" AND ")} ORDER BY key, id LIMIT ${bind(limit)}`;
			});
			return rows.map(decodeBlock);
		},

		async getPush(docId, pushId) {
			const [row] = await run<PushRow>(
				executor,
				(bind) =>
					`SELECT push_id, digest, at, response FROM ${pushes} WHERE doc_id = ${bind(docId)} AND push_id = ${bind(pushId)}`,
			);
			return row
				? {
						pushId: row.push_id,
						digest: row.digest,
						at: Number(row.at),
						response: JSON.parse(row.response),
					}
				: null;
		},

		commit(docId, change) {
			return executor.transaction(async (tx) => {
				let written = false;
				if (change.expectRev === 0) {
					const rows = await run(
						tx,
						(bind) =>
							`INSERT INTO ${heads} (doc_id, rev, horizon, updated_at) VALUES (${bind(docId)}, ${bind(change.rev)}, 0, ${bind(change.now)}) ON CONFLICT (doc_id) DO NOTHING RETURNING rev`,
					);
					written = rows.length > 0;
				}
				if (!written) {
					const rows = await run(
						tx,
						(bind) =>
							`UPDATE ${heads} SET rev = ${bind(change.rev)}, updated_at = ${bind(change.now)} WHERE doc_id = ${bind(docId)} AND rev = ${bind(change.expectRev)} RETURNING rev`,
					);
					if (rows.length === 0) return false;
				}

				for (const row of change.blocks) {
					await run(tx, (bind) => {
						const json = row.block === null ? null : JSON.stringify(row.block);
						const values = [
							docId,
							row.id,
							row.key,
							json,
							row.hash,
							row.rev,
							row.updatedAt,
						];
						return `INSERT INTO ${blocks} (doc_id, ${blockColumns}) VALUES (${values.map(bind).join(", ")}) ON CONFLICT (doc_id, id) DO UPDATE SET key = excluded.key, block = excluded.block, hash = excluded.hash, rev = excluded.rev, updated_at = excluded.updated_at`;
					});
				}
				if (change.push) {
					const { pushId, digest, at, response } = change.push;
					await run(
						tx,
						(bind) =>
							`INSERT INTO ${pushes} (doc_id, push_id, digest, at, response) VALUES (${bind(docId)}, ${bind(pushId)}, ${bind(digest)}, ${bind(at)}, ${bind(JSON.stringify(response))}) ON CONFLICT (doc_id, push_id) DO UPDATE SET digest = excluded.digest, at = excluded.at, response = excluded.response`,
					);
				}
				return true;
			});
		},

		purge(docId, { tombstonesBefore, pushesBefore }) {
			return executor.transaction(async (tx) => {
				const [head] = await run<{ horizon: SqlInteger }>(
					tx,
					(bind) =>
						`SELECT horizon FROM ${heads} WHERE doc_id = ${bind(docId)}${lockHead}`,
				);
				if (!head) return { horizon: 0 };

				let horizon = Number(head.horizon);
				const expired = (bind: (value: unknown) => string) =>
					`doc_id = ${bind(docId)} AND block IS NULL AND updated_at < ${bind(tombstonesBefore)}`;
				const [{ rev }] = await run<{ rev: SqlInteger | null }>(
					tx,
					(bind) =>
						`SELECT MAX(rev) AS rev FROM ${blocks} WHERE ${expired(bind)}`,
				);
				if (rev !== null) {
					await run(
						tx,
						(bind) => `DELETE FROM ${blocks} WHERE ${expired(bind)}`,
					);
					if (Number(rev) > horizon) {
						horizon = Number(rev);
						await run(
							tx,
							(bind) =>
								`UPDATE ${heads} SET horizon = ${bind(horizon)} WHERE doc_id = ${bind(docId)}`,
						);
					}
				}
				await run(
					tx,
					(bind) =>
						`DELETE FROM ${pushes} WHERE doc_id = ${bind(docId)} AND at < ${bind(pushesBefore)}`,
				);
				return { horizon };
			});
		},

		deleteDocument(docId) {
			return executor.transaction(async (tx) => {
				const rows = await run(
					tx,
					(bind) =>
						`DELETE FROM ${heads} WHERE doc_id = ${bind(docId)} RETURNING doc_id`,
				);
				if (rows.length === 0) return;
				await run(
					tx,
					(bind) => `DELETE FROM ${blocks} WHERE doc_id = ${bind(docId)}`,
				);
				await run(
					tx,
					(bind) => `DELETE FROM ${pushes} WHERE doc_id = ${bind(docId)}`,
				);
			});
		},
	};
}

// Version records hold the commit cursor as bytes; JSON keeps them as base64.
function encodeValue(value: unknown): string {
	return JSON.stringify(value, (_key, item) =>
		item instanceof Uint8Array
			? { $bytes: btoa(String.fromCharCode(...item)) }
			: item,
	);
}

function decodeValue(text: string): unknown {
	return JSON.parse(text, (_key, item) =>
		item &&
		typeof item === "object" &&
		typeof item.$bytes === "string" &&
		Object.keys(item).length === 1
			? Uint8Array.from(atob(item.$bytes), (char) => char.charCodeAt(0))
			: item,
	);
}

/**
 * Server versions in the same database, for the core's `versions` option:
 * one key-value table shared by all documents, separated by document id.
 * Run `migrate` (or `schemaSql`) first; it creates the table.
 */
export function createSqlVersions({
	executor,
	dialect,
	table,
}: {
	executor: SqlExecutor;
	dialect: SqlDialect;
	table?: string;
}): VersionsOptions {
	const { kv } = tableNames(dialect, table);
	function run<T = Record<string, unknown>>(
		db: SqlQuery,
		build: (bind: (value: unknown) => string) => string,
	): Promise<T[]> {
		const params: unknown[] = [];
		const sql = build((value) => {
			params.push(value);
			return dialect === "sqlite" ? "?" : `$${params.length}`;
		});
		return db.query<T>(sql, params);
	}
	function store(docId: string): KVStore {
		return {
			transaction(_stores, _mode, body) {
				return executor.transaction((db) =>
					body({
						async get<T>(name: string, key: string) {
							const [row] = await run<{ value: string }>(
								db,
								(bind) =>
									`SELECT value FROM ${kv} WHERE doc_id = ${bind(docId)} AND store = ${bind(name)} AND key = ${bind(key)}`,
							);
							return row ? (decodeValue(row.value) as T) : undefined;
						},
						async put(name, key, value) {
							await run(
								db,
								(bind) =>
									`INSERT INTO ${kv} (doc_id, store, key, value) VALUES (${bind(docId)}, ${bind(name)}, ${bind(key)}, ${bind(encodeValue(value))}) ON CONFLICT (doc_id, store, key) DO UPDATE SET value = excluded.value`,
							);
						},
						async delete(name, key) {
							await run(
								db,
								(bind) =>
									`DELETE FROM ${kv} WHERE doc_id = ${bind(docId)} AND store = ${bind(name)} AND key = ${bind(key)}`,
							);
						},
						async keys(name) {
							const rows = await run<{ key: string }>(
								db,
								(bind) =>
									`SELECT key FROM ${kv} WHERE doc_id = ${bind(docId)} AND store = ${bind(name)} ORDER BY key`,
							);
							return rows.map((row) => row.key);
						},
					}),
				);
			},
		};
	}
	return {
		kv: store,
		async remove(docId) {
			await run(
				executor,
				(bind) => `DELETE FROM ${kv} WHERE doc_id = ${bind(docId)}`,
			);
		},
	};
}
