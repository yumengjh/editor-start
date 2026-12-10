import { describe, expect, it } from "vitest";
import { createServerCore } from "../../../server/src/core";
import { createFetchHandler } from "../../../server/src/fetch";
import { createMemoryStorage } from "../../../server/src/storage/memory";
import type { Block } from "../model/types";
import { EditorStore } from "../store/store";
import { MemoryKV } from "../versions/store/kv";
import {
	createHttpSync,
	type HttpSyncOptions,
	type SyncConflict,
} from "./http";

const p = (id: string, text = id): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const text = (store: EditorStore) =>
	store.state.blocks.map((b) => b.content?.[0]?.text ?? "").join(" | ");
const edit = (store: EditorStore, id: string, value: string) =>
	store.update(id, () => p(id, value));

function server() {
	const core = createServerCore<undefined>({
		storage: createMemoryStorage(),
		authorize: () => true,
	});
	const handle = createFetchHandler(core, { prefix: "/api" });
	let online = true;
	const fetch: typeof globalThis.fetch = async (input, init) => {
		if (!online) throw new TypeError("Failed to fetch");
		return handle(new Request(new URL(String(input), "http://host"), init));
	};
	return {
		core,
		fetch,
		setOnline(value: boolean) {
			online = value;
		},
	};
}

function client(
	srv: ReturnType<typeof server>,
	blocks: Block[],
	extra: Partial<HttpSyncOptions> = {},
) {
	const store = new EditorStore(blocks);
	const session = createHttpSync({
		url: "/api",
		docId: "doc",
		fetch: srv.fetch,
		pushDelay: 60_000,
		pullInterval: 0,
		kv: new MemoryKV(),
		...extra,
	}).connect(store);
	return { store, session };
}

describe("http sync", () => {
	it("creates the document, then a second client loads the server's version", async () => {
		const srv = server();
		const a = client(srv, [p("a", "one"), p("b", "two")]);
		await a.session.flush();
		expect(a.session.status).toBe("synced");
		expect((await srv.core.getDocument("doc"))?.blocks).toEqual(
			a.store.state.blocks,
		);

		const b = client(srv, [p("sample", "local sample")]);
		await b.session.pull();
		expect(text(b.store)).toBe("one | two");
		await b.session.flush();
		expect((await srv.core.getDocument("doc"))?.blocks.length).toBe(2);
		a.session.destroy();
		b.session.destroy();
	});

	it("merges edits to different blocks and keeps both versions of the same block", async () => {
		const srv = server();
		const a = client(srv, [p("a"), p("b"), p("c")]);
		await a.session.flush();
		const settled: SyncConflict[] = [];
		const b = client(srv, [], { onConflict: (c) => settled.push(...c) });
		await b.session.pull();

		edit(a.store, "a", "A by a");
		edit(b.store, "c", "C by b");
		await a.session.flush();
		await b.session.flush();
		await a.session.pull();
		expect(text(a.store)).toBe("A by a | b | C by b");
		expect(text(b.store)).toBe("A by a | b | C by b");

		edit(a.store, "b", "B by a");
		edit(b.store, "b", "B by b");
		await a.session.flush();
		await b.session.flush();
		expect(settled).toMatchObject([
			{ id: "b", kind: "edit-edit", resolution: "both" },
		]);
		await a.session.pull();
		expect(text(a.store)).toBe("A by a | B by a | B by b | C by b");
		expect(text(b.store)).toBe(text(a.store));
		expect((await srv.core.getDocument("doc"))?.blocks).toEqual(
			a.store.state.blocks,
		);
	});

	it("keeps remote changes when undoing a local edit", async () => {
		const srv = server();
		const a = client(srv, [p("a"), p("b")]);
		await a.session.flush();
		const b = client(srv, []);
		await b.session.pull();

		edit(a.store, "a", "A local");
		edit(b.store, "b", "B remote");
		await b.session.flush();
		await a.session.pull();
		expect(text(a.store)).toBe("A local | B remote");
		a.store.undo();
		expect(text(a.store)).toBe("a | B remote");
		await a.session.flush();
		await b.session.pull();
		expect(text(b.store)).toBe("a | B remote");
	});

	it("follows inserts, deletes and moves from another client", async () => {
		const srv = server();
		const a = client(srv, [p("a"), p("b"), p("c"), p("d")]);
		await a.session.flush();
		const b = client(srv, []);
		await b.session.pull();

		b.store.move(["d"], 0);
		b.store.remove(["b"]);
		b.store.insertAfter("a", [p("x"), p("y")]);
		edit(a.store, "c", "C");
		a.store.insertAfter("c", [p("z")]);
		await b.session.flush();
		await a.session.flush();
		await b.session.pull();
		expect(text(a.store)).toBe("d | a | x | y | C | z");
		expect(text(b.store)).toBe(text(a.store));
		expect((await srv.core.getDocument("doc"))?.blocks).toEqual(
			a.store.state.blocks,
		);
	});

	it("goes offline, keeps the edits, and pushes them when the network is back", async () => {
		const srv = server();
		const a = client(srv, [p("a")]);
		await a.session.flush();
		srv.setOnline(false);
		edit(a.store, "a", "offline edit");
		await expect(a.session.flush()).rejects.toThrow();
		expect(a.session.status).toBe("offline");
		srv.setOnline(true);
		await a.session.flush();
		expect(a.session.status).toBe("synced");
		expect(
			(await srv.core.getDocument("doc"))?.blocks[0].content?.[0].text,
		).toBe("offline edit");
		a.session.destroy();
	});

	it("restores a block the server edited after it was deleted here", async () => {
		const srv = server();
		const a = client(srv, [p("a"), p("b"), p("c")]);
		await a.session.flush();
		const b = client(srv, []);
		await b.session.pull();
		edit(a.store, "b", "B edited");
		b.store.remove(["b"]);
		await a.session.flush();
		await b.session.flush();
		expect(text(b.store)).toBe("a | B edited | c");
	});
});
