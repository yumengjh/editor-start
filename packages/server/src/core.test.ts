import { hashBlock } from "@yumg/yueditor/versions";
import { describe, expect, it } from "vitest";
import { createServerCore } from "./core";
import { createMemoryStorage } from "./storage/memory";
import { paragraph, SimClient, serverBlocks } from "./testing";
import type { DocStore, PushRequest, PushResponse } from "./types";

type Ctx = { user: string; write?: boolean };

function setup(
	storage: DocStore = createMemoryStorage(),
	clock = { t: 1_000 },
) {
	const core = createServerCore<Ctx>({
		storage,
		authorize: (ctx, _doc, action) => action === "read" || ctx.write !== false,
		now: () => clock.t,
		onError: () => {},
	});
	return { core, storage, clock };
}

const me: Ctx = { user: "me" };

function texts(blocks: { content?: { text: string }[] }[]): string[] {
	return blocks.map((b) => b.content?.map((r) => r.text).join("") ?? "");
}

async function seed(core: ReturnType<typeof setup>["core"], docId = "d") {
	await core.importDocument(docId, [
		paragraph("a", "A"),
		paragraph("b", "B"),
		paragraph("c", "C"),
	]);
	const client = new SimClient(core, docId, me, "seed");
	await client.pull();
	return client;
}

function request(
	base: string,
	changes: PushRequest["changes"],
	pushId: string = crypto.randomUUID(),
): PushRequest {
	return { v: 1, model: "blocks/v1", pushId, base, changes };
}

describe("pull", () => {
	it("returns an empty document before the first write", async () => {
		const { core } = setup();
		expect(await core.pull(me, "d")).toEqual({
			exists: false,
			cursor: "1.0",
			changes: [],
		});
	});

	it("pages a first load in document order and then pulls only changes", async () => {
		const { core } = setup();
		await core.importDocument(
			"d",
			Array.from({ length: 25 }, (_, i) => paragraph(`p${i}`, `${i}`)),
		);
		const first = await core.pull(me, "d", { limit: 10 });
		expect(first.reset).toBe(true);
		expect(first.next).toBeDefined();
		const second = await core.pull(me, "d", { page: first.next, limit: 10 });
		const third = await core.pull(me, "d", { page: second.next, limit: 10 });
		expect(third.cursor).toBe("1.1");
		const ids = [...first.changes, ...second.changes, ...third.changes].map(
			(c) => c.id,
		);
		expect(ids).toEqual(Array.from({ length: 25 }, (_, i) => `p${i}`));
		expect(await core.pull(me, "d", { since: third.cursor })).toEqual({
			exists: true,
			changes: [],
			cursor: "1.1",
		});
	});

	it("sends a reset once tombstones the client needed were purged", async () => {
		const { core, clock } = setup();
		const a = await seed(core);
		const old = a.cursor;
		a.local = a.local.filter((b) => b.id !== "b");
		await a.sync();
		expect((await core.pull(me, "d", { since: old })).changes).toEqual([
			{ id: "b", deleted: true },
		]);
		clock.t += 31 * 24 * 3600 * 1000;
		await core.maintenance("d");
		const res = await core.pull(me, "d", { since: old });
		expect(res.reset).toBe(true);
		expect(res.changes.map((c) => c.id)).toEqual(["a", "c"]);
	});
});

describe("push", () => {
	it("accepts changes on the current base and assigns keys", async () => {
		const { core } = setup();
		const a = await seed(core);
		a.local.splice(1, 0, paragraph("n", "N"));
		a.local[0] = paragraph("a", "A2");
		await a.sync();
		expect(texts(await serverBlocks(core, "d"))).toEqual(["A2", "N", "B", "C"]);
		expect(a.cursor).toBe("1.2");
	});

	it("merges edits to different blocks on a stale base", async () => {
		const { core } = setup();
		const a = await seed(core);
		const b = new SimClient(core, "d", me, "b");
		await b.pull();
		a.local[0] = paragraph("a", "A from a");
		b.local[2] = paragraph("c", "C from b");
		await a.sync();
		await b.sync();
		expect(b.conflicts).toBe(0);
		expect(texts(b.local)).toEqual(["A from a", "B", "C from b"]);
		await a.pull();
		expect(texts(a.local)).toEqual(["A from a", "B", "C from b"]);
	});

	it("applies the conflict table", async () => {
		const { core } = setup();
		const a = await seed(core);
		const base = a.cursor;
		const hash = (id: string) => a.base.get(id)?.hash as string;
		// The server moves on: a edited, b deleted, c untouched.
		const server = new SimClient(core, "d", me, "server");
		await server.pull();
		server.local[0] = paragraph("a", "A server");
		server.local = server.local.filter((x) => x.id !== "b");
		await server.sync();

		const res = (await core.push(
			me,
			"d",
			request(base, [
				{
					op: "put",
					id: "a",
					block: paragraph("a", "A client"),
					baseHash: hash("a"),
				},
				{
					op: "put",
					id: "b",
					block: paragraph("b", "B client"),
					baseHash: hash("b"),
				},
				{ op: "delete", id: "c", baseHash: hash("c") },
			]),
		)) as Extract<PushResponse, { status: "conflict" }>;
		expect(res.status).toBe("conflict");
		expect(res.conflicts).toMatchObject([
			{
				id: "a",
				kind: "edit-edit",
				server: { id: "a", block: paragraph("a", "A server") },
			},
			{ id: "b", kind: "edit-delete", server: { id: "b", deleted: true } },
		]);
		expect(res.changes.map((c) => c.id).sort()).toEqual(["a", "b"]);
		// Nothing was written.
		expect(texts(await serverBlocks(core, "d"))).toEqual(["A server", "C"]);

		// The same edit as the server's is not a conflict; deleting a block the
		// server edited is.
		const same = await core.push(
			me,
			"d",
			request(base, [
				{
					op: "put",
					id: "a",
					block: paragraph("a", "A server"),
					baseHash: hash("a"),
				},
			]),
		);
		expect(same.status).toBe("ok");
		const del = await core.push(
			me,
			"d",
			request(base, [{ op: "delete", id: "a", baseHash: hash("a") }]),
		);
		expect(del).toMatchObject({
			status: "conflict",
			conflicts: [{ id: "a", kind: "delete-edit" }],
		});
		// Deleting a block the server also deleted, or moving it, is fine.
		const gone = await core.push(
			me,
			"d",
			request(base, [{ op: "delete", id: "b", baseHash: hash("b") }]),
		);
		expect(gone.status).toBe("ok");
	});

	it("places a block after a deleted anchor where the anchor was", async () => {
		const { core } = setup();
		const a = await seed(core);
		const base = a.cursor;
		const b = new SimClient(core, "d", me, "b");
		await b.pull();
		b.local = b.local.filter((x) => x.id !== "b");
		await b.sync();
		const res = await core.push(
			me,
			"d",
			request(base, [
				{
					op: "put",
					id: "n",
					block: paragraph("n", "N"),
					baseHash: null,
					after: "b",
				},
			]),
		);
		expect(res.status).toBe("ok");
		expect(texts(await serverBlocks(core, "d"))).toEqual(["A", "N", "C"]);
	});

	it("chains several new blocks after the same anchor in client order", async () => {
		const { core } = setup();
		const a = await seed(core);
		a.local.splice(
			1,
			0,
			paragraph("x", "X"),
			paragraph("y", "Y"),
			paragraph("z", "Z"),
		);
		a.local.push(paragraph("w", "W"));
		a.local.unshift(paragraph("v", "V"));
		await a.sync();
		expect(texts(await serverBlocks(core, "d"))).toEqual([
			"V",
			"A",
			"X",
			"Y",
			"Z",
			"B",
			"C",
			"W",
		]);
	});

	it("moves blocks", async () => {
		const { core } = setup();
		const a = await seed(core);
		const [x, y, z] = a.local;
		a.local = [z, x, y];
		await a.sync();
		expect(texts(await serverBlocks(core, "d"))).toEqual(["C", "A", "B"]);
	});

	it("returns the first result for a retried push and rejects a reused id", async () => {
		const { core } = setup();
		const a = await seed(core);
		const body = request(
			a.cursor,
			[
				{
					op: "put",
					id: "n",
					block: paragraph("n", "N"),
					baseHash: null,
					after: "c",
				},
			],
			"p1",
		);
		const first = await core.push(me, "d", body);
		const again = await core.push(me, "d", structuredClone(body));
		expect(again).toEqual(first);
		expect(texts(await serverBlocks(core, "d"))).toEqual(["A", "B", "C", "N"]);
		await expect(
			core.push(me, "d", {
				...body,
				changes: [{ op: "move", id: "n", after: null }],
			}),
		).rejects.toMatchObject({ code: "conflict" });
	});

	it("asks a client that never synced an existing document to pull first", async () => {
		const { core } = setup();
		await seed(core);
		const res = await core.push(
			me,
			"d",
			request("", [
				{
					op: "put",
					id: "q",
					block: paragraph("q", "Q"),
					baseHash: null,
					after: null,
				},
			]),
		);
		expect(res).toMatchObject({
			status: "conflict",
			conflicts: [],
			pull: true,
		});
	});

	it("retries when another writer commits in between", async () => {
		const inner = createMemoryStorage();
		let interfere = false;
		const { core } = setup({
			...inner,
			async commit(docId, commit) {
				if (interfere) {
					interfere = false;
					const other = await inner.blocks(docId, ["c"]);
					const row = other[0];
					const block = paragraph("c", "C other");
					await inner.commit(docId, {
						expectRev: commit.expectRev,
						rev: commit.expectRev + 1,
						now: commit.now,
						blocks: [
							{
								...row,
								block,
								hash: await hashBlock(block),
								rev: commit.expectRev + 1,
							},
						],
					});
				}
				return inner.commit(docId, commit);
			},
		});
		const a = await seed(core);
		interfere = true;
		a.local[0] = paragraph("a", "A mine");
		await a.sync();
		expect(interfere).toBe(false);
		expect(texts(await serverBlocks(core, "d"))).toEqual([
			"A mine",
			"B",
			"C other",
		]);
		expect(texts(a.local)).toEqual(["A mine", "B", "C other"]);
	});

	it("validates requests and authorization", async () => {
		const { core } = setup();
		const a = await seed(core);
		await expect(
			core.push({ user: "r", write: false }, "d", request(a.cursor, [])),
		).rejects.toMatchObject({
			code: "forbidden",
		});
		await expect(
			core.push(me, "d", { ...request(a.cursor, []), v: 2 }),
		).rejects.toMatchObject({
			code: "unsupported",
		});
		const bad = [
			{
				op: "put",
				id: "a",
				block: { ...paragraph("a", "x"), extra: 1 },
				baseHash: null,
				after: null,
			},
			{
				op: "put",
				id: "a",
				block: paragraph("zz", "x"),
				baseHash: null,
				after: null,
			},
			{ op: "put", id: "a", block: paragraph("a", "x"), baseHash: null },
			{ op: "delete", id: "a", baseHash: "nope" },
			{ op: "jump", id: "a" },
		];
		for (const change of bad) {
			await expect(
				core.push(me, "d", request(a.cursor, [change as never])),
			).rejects.toMatchObject({
				code: "bad-request",
			});
		}
		await expect(
			core.push(me, "d", request("1.zz9", [])),
		).resolves.toMatchObject({ status: "conflict", pull: true });
		await expect(
			core.pull(me, "d", { since: "garbage" }),
		).rejects.toMatchObject({ code: "bad-request" });
	});
});

describe("convergence", () => {
	function rng(seed: number) {
		return () => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		};
	}

	it("random concurrent clients converge to the server", async () => {
		for (const seedValue of [1, 2, 3, 4, 5, 6]) {
			const random = rng(seedValue);
			const { core } = setup();
			await core.importDocument(
				"d",
				Array.from({ length: 8 }, (_, i) => paragraph(`s${i}`, `s${i}`)),
			);
			const clients = Array.from(
				{ length: 3 },
				(_, i) => new SimClient(core, "d", me, `c${seedValue}-${i}`),
			);
			for (const c of clients) await c.pull();
			let fresh = 0;
			for (let step = 0; step < 150; step++) {
				const c = clients[Math.floor(random() * clients.length)];
				const r = random();
				const i = Math.floor(random() * Math.max(1, c.local.length));
				if (r < 0.3 && c.local.length > 0) {
					const block = c.local[i];
					c.local[i] = paragraph(
						block.id,
						`${block.content?.[0]?.text}+${c.name}`,
					);
				} else if (r < 0.45) {
					c.local.splice(
						i,
						0,
						paragraph(`n${seedValue}-${++fresh}`, `new ${fresh}`),
					);
				} else if (r < 0.55 && c.local.length > 1) {
					c.local.splice(i, 1);
				} else if (r < 0.65 && c.local.length > 1) {
					const [moved] = c.local.splice(i, 1);
					c.local.splice(Math.floor(random() * (c.local.length + 1)), 0, moved);
				} else if (r < 0.85) {
					await c.sync(random() < 0.5 ? "mine" : "theirs");
				} else {
					await c.pull();
				}
			}
			for (const c of clients) await c.sync("theirs");
			for (const c of clients) await c.pull();
			const server = await serverBlocks(core, "d");
			for (const c of clients) expect(c.local).toEqual(server);
			expect(new Set(server.map((b) => b.id)).size).toBe(server.length);
		}
	});
});
