import { afterEach, describe, expect, it, vi } from "vitest";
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
import { dropRequests, HttpError } from "./request";

const p = (id: string, text = id): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const textOf = (doc: { blocks: readonly Block[] } | null) =>
	doc?.blocks.map((b) => b.content?.[0]?.text ?? "").join(" | ");
const text = (store: EditorStore) => textOf(store.state);
const edit = (store: EditorStore, id: string, value: string) =>
	store.update(id, () => p(id, value));

function server(policy = {}) {
	const core = createServerCore<undefined>({
		storage: createMemoryStorage(),
		authorize: () => true,
		policy,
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

	it("is not synced when a pull or a push was refused, whatever comes after", async () => {
		const srv = server();
		let refuse = "";
		const fetch: typeof globalThis.fetch = (input, init) => {
			if (init?.method === refuse) throw new HttpError(401, "key", "No key");
			return srv.fetch(input, init);
		};
		const { store, session } = client(srv, [p("a", "one")], { fetch });
		await session.flush();

		refuse = "GET";
		await session.pull();
		await expect(session.flush()).rejects.toThrow("No key");
		expect(session.status).toBe("error");

		refuse = "POST";
		edit(store, "a", "two");
		await expect(session.flush()).rejects.toThrow("No key");
		await session.pull();
		expect(session.status).toBe("error");
		expect(session.error).toMatchObject({ status: 401 });

		refuse = "";
		await session.flush();
		expect(session.status).toBe("synced");
		expect(textOf(await srv.core.getDocument("doc"))).toBe("two");
		session.destroy();
	});

	it("settles when the answer to a push was lost", async () => {
		const srv = server();
		const kv = new MemoryKV();
		const before = [p("a", "one"), p("b", "two")];
		const a = client(srv, before, { kv });
		await a.session.flush();
		a.session.destroy();

		let pushes = 0;
		const fetch: typeof globalThis.fetch = async (input, init) => {
			const response = await srv.fetch(input, init);
			if (init?.method !== "POST") return response;
			if (++pushes > 5) throw new HttpError(400, "bad-request", "Too many");
			if (pushes === 1) throw new TypeError("Connection lost");
			return response;
		};
		const b = client(srv, before, { kv, fetch });
		edit(b.store, "b", "two, edited");
		await expect(b.session.flush()).rejects.toThrow("Connection lost");
		await b.session.flush();
		expect(b.session.status).toBe("synced");
		expect(pushes).toBe(2);
		expect(textOf(await srv.core.getDocument("doc"))).toBe("one | two, edited");
		b.session.destroy();
	});

	it("gets all that others changed when a push is told to pull", async () => {
		const srv = server({ maxPullLimit: 3 });
		const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);
		const a = client(
			srv,
			ids.map((id) => p(id)),
		);
		await a.session.flush();
		const b = client(srv, []);
		await b.session.pull();
		for (const id of ids.slice(0, 6)) edit(a.store, id, `${id} by a`);
		await a.session.flush();
		edit(b.store, "p9", "p9 by b");
		await b.session.flush();
		await a.session.pull();
		expect(text(b.store)).toContain("p5 by a | p6");
		expect(text(b.store)).toBe(text(a.store));
		a.session.destroy();
		b.session.destroy();
	});

	it("keeps what is written while changes are being applied", async () => {
		const srv = server();
		const kv = new MemoryKV();
		const before = [p("a", "one"), p("b", "two")];
		const a = client(srv, before, { kv });
		await a.session.flush();
		a.session.destroy();
		const b = client(srv, []);
		await b.session.pull();
		edit(b.store, "a", "one by b");
		await b.session.flush();

		const c = client(srv, before, { kv });
		// The first hash is made when the change from b is there: it has to know
		// which blocks were edited here.
		const digest = vi.spyOn(crypto.subtle, "digest");
		digest.mockImplementationOnce((...args) => {
			edit(c.store, "a", "one by c");
			return crypto.subtle.digest(...args);
		});
		await c.session.flush();
		digest.mockRestore();
		expect(text(c.store)).toBe("one by b | one by c | two");
		c.session.destroy();
		b.session.destroy();
	});

	it("changes nothing once it is destroyed", async () => {
		const srv = server();
		const kv = new MemoryKV();
		let ends = false;
		const a = client(srv, [p("a", "one"), p("b", "two")], {
			kv,
			// The answer is there, and not applied yet.
			accept: () => {
				if (ends) a.session.destroy();
			},
		});
		await a.session.flush();
		const b = client(srv, []);
		await b.session.pull();
		edit(b.store, "b", "two by b");
		await b.session.flush();

		ends = true;
		await a.session.pull();
		expect(text(a.store)).toBe("one | two");
		// Later it gets the change; it does not undo it.
		const again = client(srv, a.store.state.blocks, { kv });
		await again.session.flush();
		expect(text(again.store)).toBe("one | two by b");
		again.session.destroy();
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

describe("coming back to the page", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	/** A page that can be left, and a server that at times never answers. */
	async function page() {
		const doc = Object.assign(new EventTarget(), {
			visibilityState: "visible",
		});
		const win = new EventTarget();
		vi.stubGlobal("document", doc);
		vi.stubGlobal("window", win);
		const srv = server();
		const other = client(srv, [p("a", "one")]);
		await other.session.flush();
		let stuck: string | null = null;
		const asked: string[] = [];
		const fetch: typeof globalThis.fetch = (input, init) => {
			asked.push(init?.method ?? "GET");
			if (init?.method !== stuck) return srv.fetch(input, init);
			return new Promise((_, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new DOMException("Aborted", "AbortError")),
				);
			});
		};
		const mine = client(srv, [p("a", "one")], { fetch });
		await mine.session.pull();
		await mine.session.flush();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		return {
			mine,
			other,
			asked,
			stick: (method: string | null) => {
				stuck = method;
			},
			show(visible: boolean) {
				vi.advanceTimersByTime(100);
				doc.visibilityState = visible ? "visible" : "hidden";
				doc.dispatchEvent(new Event("visibilitychange"));
			},
			online: () => win.dispatchEvent(new Event("online")),
		};
	}

	it("does not wait for a request that stopped while it was away", async () => {
		const { mine, other, asked, stick, show } = await page();
		edit(other.store, "a", "two");
		await other.session.flush();
		stick("GET");
		const before = asked.length;
		void mine.session.pull();
		await vi.waitFor(() => expect(asked.length).toBe(before + 1));
		show(false);
		await vi.advanceTimersByTimeAsync(60_000);
		stick(null);
		show(true);
		expect(text(mine.store)).toBe("one");
		await vi.advanceTimersByTimeAsync(2100);
		await vi.waitFor(() => expect(text(mine.store)).toBe("two"));
		await vi.waitFor(() => expect(mine.session.status).toBe("synced"));
		mine.session.destroy();
		other.session.destroy();
	});

	it("sends again what was on its way, once", async () => {
		const { mine, other, asked, stick, show, online } = await page();
		stick("POST");
		edit(mine.store, "a", "mine");
		void mine.session.flush();
		await vi.waitFor(() => expect(asked.at(-1)).toBe("POST"));
		show(false);
		stick(null);
		show(true);
		online();
		await vi.advanceTimersByTimeAsync(2100);
		await vi.waitFor(() => expect(mine.session.status).toBe("synced"));
		await other.session.pull();
		expect(text(other.store)).toBe("mine");
		mine.session.destroy();
		other.session.destroy();
	});

	it("does not wait for it either when the user asks", async () => {
		const { mine, other, asked, stick } = await page();
		edit(other.store, "a", "two");
		await other.session.flush();
		stick("GET");
		const before = asked.length;
		void mine.session.pull();
		await vi.waitFor(() => expect(asked.length).toBe(before + 1));
		stick(null);
		dropRequests(5000);
		expect(asked.length).toBe(before + 1);
		vi.advanceTimersByTime(6000);
		dropRequests(5000);
		await vi.waitFor(() => expect(text(mine.store)).toBe("two"));
		mine.session.destroy();
		other.session.destroy();
	});

	it("leaves a large one alone: it may still be arriving", async () => {
		const { mine, asked, stick, show } = await page();
		stick("POST");
		edit(mine.store, "a", "long ".repeat(30_000));
		void mine.session.flush();
		await vi.waitFor(() => expect(asked.at(-1)).toBe("POST"));
		const before = asked.length;
		show(false);
		show(true);
		await vi.advanceTimersByTimeAsync(5000);
		expect(asked.length).toBe(before);
		mine.session.destroy();
	});
});
