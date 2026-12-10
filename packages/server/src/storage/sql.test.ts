import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { describeDocStore } from "./conformance.js";
import { nodeSqliteExecutor } from "./node-sqlite.js";
import {
	createSqlStorage,
	migrate,
	type SqlExecutor,
	schemaSql,
} from "./sql.js";

describeDocStore("SQLite DocStore", async () => {
	const db = new DatabaseSync(":memory:");
	const executor = nodeSqliteExecutor(db);
	try {
		await migrate(executor, "sqlite");
		return {
			store: createSqlStorage({ executor, dialect: "sqlite" }),
			close: () => db.close(),
		};
	} catch (error) {
		db.close();
		throw error;
	}
});

it("leaves migration to the host and isolates custom table prefixes", async () => {
	const db = new DatabaseSync(":memory:");
	const executor = nodeSqliteExecutor(db);
	try {
		const first = createSqlStorage({
			executor,
			dialect: "sqlite",
			table: "test_one_",
		});
		const second = createSqlStorage({
			executor,
			dialect: "sqlite",
			table: "test_two_",
		});
		await expect(first.head("doc")).rejects.toThrow("no such table");
		await migrate(executor, "sqlite", "test_one_");
		await migrate(executor, "sqlite", "test_two_");
		await migrate(executor, "sqlite", "test_one_");
		await first.commit("doc", { expectRev: 0, rev: 1, now: 1, blocks: [] });
		expect(await first.head("doc")).toEqual({
			rev: 1,
			horizon: 0,
			updatedAt: 1,
		});
		expect(await second.head("doc")).toBeNull();
	} finally {
		db.close();
	}
});

it("rejects nested SQLite transactions and rolls back before queued queries run", async () => {
	const db = new DatabaseSync(":memory:");
	const executor = nodeSqliteExecutor(db);
	try {
		await executor.query("CREATE TABLE items (id TEXT)", []);
		const attempt = executor.transaction(async (tx) => {
			await tx.query("INSERT INTO items (id) VALUES (?)", ["uncommitted"]);
			await executor.transaction(async () => {});
		});
		const rows = executor.query("SELECT id FROM items", []);
		await expect(attempt).rejects.toThrow("Nested SQLite transactions");
		expect(await rows).toEqual([]);
		await executor.transaction(async (tx) => {
			await tx.query("INSERT INTO items (id) VALUES (?)", ["committed"]);
		});
		expect(await executor.query("SELECT id FROM items", [])).toEqual([
			{ id: "committed" },
		]);
	} finally {
		db.close();
	}
});

it("generates PostgreSQL schema and numbered scan and compare-and-swap parameters", async () => {
	const statements: { sql: string; params: unknown[] }[] = [];
	const executor: SqlExecutor = {
		async query(sql, params) {
			statements.push({ sql, params });
			return [];
		},
		transaction(fn) {
			return fn({ query: this.query });
		},
	};
	const table = "sync_";
	const store = createSqlStorage({ executor, dialect: "postgres", table });
	await store.scan("doc", {
		sinceRev: 2,
		upToRev: 9,
		after: { key: "a0", id: "b" },
		includeDeleted: false,
		limit: 7,
	});
	await store.commit("doc", {
		expectRev: 4,
		rev: 5,
		now: 1_800_000_000_000,
		blocks: [],
	});

	expect(schemaSql("postgres", table).join("\n")).toMatchInlineSnapshot(`
		"CREATE TABLE IF NOT EXISTS "sync_heads" (doc_id TEXT COLLATE "C" NOT NULL PRIMARY KEY, rev BIGINT NOT NULL, horizon BIGINT NOT NULL, updated_at BIGINT NOT NULL)
		CREATE TABLE IF NOT EXISTS "sync_blocks" (doc_id TEXT COLLATE "C" NOT NULL, id TEXT COLLATE "C" NOT NULL, key TEXT COLLATE "C" NOT NULL, block TEXT, hash TEXT, rev BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY (doc_id, id))
		CREATE INDEX IF NOT EXISTS "sync_blocks_by_key" ON "sync_blocks" (doc_id, key, id)
		CREATE INDEX IF NOT EXISTS "sync_blocks_by_rev" ON "sync_blocks" (doc_id, rev)
		CREATE TABLE IF NOT EXISTS "sync_pushes" (doc_id TEXT COLLATE "C" NOT NULL, push_id TEXT COLLATE "C" NOT NULL, digest TEXT NOT NULL, at BIGINT NOT NULL, response TEXT NOT NULL, PRIMARY KEY (doc_id, push_id))
		CREATE TABLE IF NOT EXISTS "sync_kv" (doc_id TEXT COLLATE "C" NOT NULL, store TEXT COLLATE "C" NOT NULL, key TEXT COLLATE "C" NOT NULL, value TEXT NOT NULL, PRIMARY KEY (doc_id, store, key))"
	`);
	expect(statements.map(({ sql }) => sql).join("\n")).toMatchInlineSnapshot(`
		"SELECT id, key, block, hash, rev, updated_at FROM "sync_blocks" WHERE doc_id = $1 AND rev > $2 AND rev <= $3 AND (key > $4 OR (key = $5 AND id > $6)) AND block IS NOT NULL ORDER BY key, id LIMIT $7
		UPDATE "sync_heads" SET rev = $1, updated_at = $2 WHERE doc_id = $3 AND rev = $4 RETURNING rev"
	`);
	expect(statements.map(({ params }) => params)).toEqual([
		["doc", 2, 9, "a0", "a0", "b", 7],
		[5, 1_800_000_000_000, "doc", 4],
	]);
});

it("keeps server versions in the same SQLite database and deletes them with the document", async () => {
	const { createServerCore } = await import("../core.js");
	const { paragraph } = await import("../testing.js");
	const { createSqlVersions } = await import("./sql.js");
	const db = new DatabaseSync(":memory:");
	const executor = nodeSqliteExecutor(db);
	try {
		await migrate(executor, "sqlite");
		const core = createServerCore<{ user: string }>({
			storage: createSqlStorage({ executor, dialect: "sqlite" }),
			versions: createSqlVersions({ executor, dialect: "sqlite" }),
			authorize: () => true,
			onError: (error) => {
				throw error;
			},
		});
		const me = { user: "me" };
		await core.importDocument("doc", [
			paragraph("a", "A"),
			paragraph("b", "B"),
		]);
		const saved = await core.versions.create(me, "doc", { name: "v1" });
		const [listed] = await core.versions.list(me, "doc");
		expect(listed).toEqual(saved);
		expect(listed.cursor).toBe("1.1");
		await core.versions.restore(me, "doc", saved.id);
		expect((await core.getDocument("doc"))?.blocks.map((b) => b.id)).toEqual([
			"a",
			"b",
		]);

		await core.deleteDocument("doc");
		const rows = executor.query<{ n: number }>(
			"SELECT count(*) AS n FROM yueditor_kv",
			[],
		);
		expect((await rows)[0].n).toBe(0);
	} finally {
		db.close();
	}
});
