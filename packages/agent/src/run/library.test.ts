import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createLibrarySync,
	type LibraryItem,
	type LibrarySync,
} from "../../../folio/src/sync/library";
import { createServerCore } from "../../../server/src/core";
import { createFetchHandler } from "../../../server/src/fetch";
import { createMemoryStorage } from "../../../server/src/storage/memory";
import { librarySettings } from "./library";
import { type Item, later } from "./settings";

const memory = (id: string, text: string, at: number): Item => ({
	kind: "memory",
	id,
	at,
	value: { text, since: 1 },
});
const gone = (id: string, at: number): Item => ({
	kind: "memory",
	id,
	at,
	value: null,
});
const secret = (id: string, value: string): Item => ({
	kind: "secret",
	id,
	at: 1,
	value,
});

function server() {
	const core = createServerCore<undefined>({
		storage: createMemoryStorage(),
		authorize: () => true,
	});
	const handle = createFetchHandler(core, { prefix: "/api" });
	return {
		fetch: (async (input, init) =>
			handle(
				new Request(new URL(String(input), "http://host"), init),
			)) as typeof fetch,
		/** The items in the library, as the server has them. */
		async items() {
			const blocks = (await core.getDocument("agent"))?.blocks ?? [];
			return Object.fromEntries(
				blocks.map(({ id, type, props }) => [
					id,
					{ type, props: (props as { item?: unknown }).item },
				]),
			);
		},
	};
}

/** What stays on a device when the page is closed. */
const disk = () => ({
	items: new Map<string, LibraryItem>(),
	state: new Map<string, unknown>(),
	local: [] as Item[],
	/** Reading the items takes until then. */
	read: Promise.resolve() as Promise<unknown>,
	isFull: false,
});

const open: { end(): void }[] = [];
function device(srv: ReturnType<typeof server>, on = disk()) {
	let library: LibrarySync | null = null;
	let localListener: ((items: Item[]) => void) | undefined;
	const store = librarySettings({
		createLibrarySync(options) {
			library = createLibrarySync(options);
			return library;
		},
		sync: {
			url: "/api",
			fetch: srv.fetch,
			pushDelay: 60_000,
			pullInterval: 0,
			state: {
				get: async (key) => structuredClone(on.state.get(key)),
				set: async (key, value) =>
					void on.state.set(key, structuredClone(value)),
				delete: async (key) => void on.state.delete(key),
			},
		},
		keep: {
			async load() {
				await on.read;
				return structuredClone([...on.items.values()]);
			},
			async put(item) {
				if (on.isFull) throw new Error("full");
				on.items.set(item.id, structuredClone(item));
			},
			async remove(ids) {
				for (const id of ids) on.items.delete(id);
			},
		},
		local: {
			load: () => on.local,
			put: (item) => void on.local.push(item),
			subscribe(listener) {
				localListener = listener;
				return () => {
					localListener = undefined;
				};
			},
		},
	});
	open.push(store);
	const heard: Item[] = [];
	/** What the views have, which go by `later`. */
	const seen = new Map<string, Item>();
	const see = (item: Item) => {
		const old = seen.get(item.id);
		seen.set(item.id, old ? later(old, item) : item);
	};
	store.subscribe?.((items) => {
		heard.push(...items);
		items.forEach(see);
	});
	return {
		store,
		on,
		heard,
		library: () => library,
		tellLocal: (items: Item[]) => localListener?.(items),
		async put(item: Item) {
			see(item);
			await store.put(item);
		},
		async go() {
			await store.load();
			await library?.sync();
		},
		/** The memories that are kept; the views have to have the same. */
		async memories() {
			const found = (await store.load()).filter((i) => i.kind === "memory");
			const texts = (items: Item[]) =>
				Object.fromEntries(
					items.flatMap(({ id, value }) =>
						value ? [[id, (value as { text: string }).text]] : [],
					),
				);
			expect(texts([...seen.values()])).toEqual(texts(found));
			return texts(found);
		},
	};
}
type Device = ReturnType<typeof device>;

/** Until neither has anything new for the other. */
async function settle(...all: Device[]) {
	for (let i = 0; i < 3; i++) for (const each of all) await each.go();
}
function pair() {
	const srv = server();
	return { srv, a: device(srv), b: device(srv) };
}

const error = vi.fn();
beforeEach(() => {
	error.mockClear();
	vi.spyOn(console, "error").mockImplementation(error);
});
afterEach(() => {
	for (const store of open.splice(0)) store.end();
	vi.restoreAllMocks();
});

it("brings records to another device, and tells of them there only", async () => {
	const { srv, a, b } = pair();
	await a.put(memory("m", "one", 10));
	await settle(a, b);
	expect(await srv.items()).toEqual({
		"memory:m": {
			type: "memory",
			props: { value: { text: "one", since: 1 }, updatedAt: 10 },
		},
	});
	expect(b.heard).toEqual([memory("m", "one", 10)]);
	expect(await b.memories()).toEqual({ m: "one" });

	await b.put(memory("m", "two", 20));
	await settle(b, a);
	expect(a.heard).toEqual([memory("m", "two", 20)]);
	expect(b.heard).toHaveLength(1);
	expect(await a.memories()).toEqual({ m: "two" });
	expect(error).not.toHaveBeenCalled();
});

it("tells that a record was removed, later than it had it", async () => {
	const { srv, a, b } = pair();
	// By a clock that is ahead.
	const at = Date.now() + 1e9;
	await a.put(memory("m", "one", at));
	await settle(a, b);
	await a.put(gone("m", at + 1));
	await settle(a, b);
	expect(b.heard.at(-1)).toEqual(gone("m", at + 1));
	expect(a.heard).toEqual([]);
	expect(await srv.items()).toEqual({});
	expect(a.on.items.size + b.on.items.size).toBe(0);
	expect(await b.memories()).toEqual({});
});

it("keeps keys on the device, and takes nothing else from there", async () => {
	const { srv, a, b } = pair();
	a.on.local.push(memory("before", "not from here", 1));
	const key = secret("search exa", "k");
	await a.put(key);
	await a.put(memory("m", "one", 1));
	await settle(a, b);
	expect(await a.store.load()).toEqual([memory("m", "one", 1), key]);
	expect(await b.store.load()).toEqual([memory("m", "one", 1)]);
	expect(Object.keys(await srv.items())).toEqual(["memory:m"]);
	expect([...a.on.items.keys()]).toEqual(["memory:m"]);

	a.tellLocal([memory("before", "not from here", 2)]);
	expect(a.heard).toEqual([]);
	a.tellLocal([key]);
	expect(a.heard).toEqual([key]);
});

it("keeps items it does not understand, without handing them out", async () => {
	const { srv, a, b } = pair();
	const odd: LibraryItem[] = [
		{ id: "mood:1", type: "mood", props: { value: "good", updatedAt: 1 } },
		{ id: "memory:x", type: "memory", props: { value: 7, updatedAt: 1 } },
		{ id: "memory", type: "memory", props: {} },
		{ id: "secret:s", type: "secret", props: { value: "k", updatedAt: 1 } },
	];
	for (const item of odd) a.on.items.set(item.id, item);
	await settle(a, b);
	expect(await b.store.load()).toEqual([]);
	expect(b.heard).toEqual([]);
	await b.put(memory("m", "one", 1));
	// There is nothing that the user could have removed.
	await b.put(gone("x", 2));
	await settle(b, a);
	expect(Object.keys(await srv.items()).sort()).toEqual(
		[...odd.map(({ id }) => id), "memory:m"].sort(),
	);
	for (const item of odd) expect(b.on.items.get(item.id)).toEqual(item);
	expect(await a.memories()).toEqual({ m: "one" });
});

describe("while loading", () => {
	async function restarted() {
		const { srv, a, b } = pair();
		await a.put(memory("m", "one", 10));
		await a.put(memory("n", "other", 10));
		await settle(a, b);
		a.store.end();
		return { srv, b, on: a.on };
	}

	it("does not sync before all is there, and takes changes", async () => {
		const { srv, b, on } = await restarted();
		let release = () => {};
		on.read = new Promise<void>((resolve) => {
			release = resolve;
		});
		const a = device(srv, on);
		const loaded = a.store.load();
		const putting = Promise.all([
			a.put(memory("new", "new", 20)),
			a.put(memory("m", "two", 20)),
			// What is there is later, by a clock that was ahead.
			a.put(memory("n", "too early", 5)),
		]);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(a.library()).toBeNull();
		release();
		await loaded;
		await putting;
		await settle(a, b);
		const all = { m: "two", n: "other", new: "new" };
		expect(await b.memories()).toEqual(all);
		expect(Object.keys(await srv.items())).toHaveLength(3);
	});

	it("removes nothing when it fails, and tries again", async () => {
		const { srv, b, on } = await restarted();
		on.read = Promise.reject(new Error("broken"));
		const a = device(srv, on);
		await expect(a.store.load()).rejects.toThrow("broken");
		await expect(a.store.put(memory("m", "x", 20))).rejects.toThrow("broken");
		expect(a.library()).toBeNull();
		await b.go();
		expect(await b.memories()).toEqual({ m: "one", n: "other" });

		on.read = Promise.resolve();
		expect(await a.store.load()).toHaveLength(2);
		await settle(a, b);
		expect(await b.memories()).toEqual({ m: "one", n: "other" });
	});
});

describe("when both changed the same record", () => {
	it.each([
		["the later one", memory("m", "B", 30), memory("m", "C", 50), "C"],
		// Only the time differs from before: the value would be the other's.
		["a later one back", memory("m", "A", 50), memory("m", "C", 30), "A"],
		["one after back", memory("m", "A", 30), memory("m", "C", 50), "C"],
		["the same time", memory("m", "B", 50), memory("m", "C", 50), "C"],
	])("takes all of one: %s", async (_, one, other, wins) => {
		for (const [first, second] of [
			[one, other],
			[other, one],
		]) {
			const { srv, a, b } = pair();
			await a.put(memory("m", "A", 10));
			await settle(a, b);
			await a.put(first);
			await b.put(second);
			await settle(a, b);
			expect(await a.memories()).toEqual({ m: wins });
			expect(await b.memories()).toEqual({ m: wins });
			const props = { value: { text: wins, since: 1 }, updatedAt: 50 };
			expect(await srv.items()).toEqual({
				"memory:m": { type: "memory", props },
			});
			expect(a.on.items).toEqual(b.on.items);
		}
	});

	it("also when they never synced before", async () => {
		const { a, b } = pair();
		await a.put(memory("m", "old", 10));
		await b.put(memory("m", "new", 20));
		await settle(a, b);
		expect(await a.memories()).toEqual({ m: "new" });
		expect(await b.memories()).toEqual({ m: "new" });
	});

	it("keeps what one changed and the other removed", async () => {
		for (const isFirst of [true, false]) {
			const { a, b } = pair();
			await a.put(memory("m", "A", 10));
			await settle(a, b);
			await a.put(gone("m", 50));
			await b.put(memory("m", "B", 30));
			await settle(...(isFirst ? [a, b] : [b, a]));
			// Told as later than its removal, or the views would not take it.
			expect(a.heard).toEqual([memory("m", "B", 51)]);
			expect(await a.memories()).toEqual({ m: "B" });
			expect(await b.memories()).toEqual({ m: "B" });
		}
	});
});

describe("put", () => {
	it("refuses what the server would not take", async () => {
		const { a } = pair();
		await a.store.put(memory("m", "字".repeat(130_000), 1));
		// Fewer characters than the limit, but not bytes.
		await expect(
			a.store.put(memory("m", "字".repeat(140_000), 2)),
		).rejects.toThrow("Too large");
		await a.store.put(memory("i".repeat(121), "one", 1));
		await expect(
			a.store.put(memory("i".repeat(122), "one", 1)),
		).rejects.toThrow("too long");
		expect(a.on.items.size).toBe(2);
		expect(a.on.items.get("memory:m")?.props.updatedAt).toBe(1);
	});

	it("leaves all as it was when there is no room", async () => {
		const { srv, a, b } = pair();
		await a.put(memory("m", "one", 10));
		await settle(a, b);
		a.on.isFull = true;
		await expect(a.store.put(memory("m", "two", 20))).rejects.toThrow("full");
		await settle(a, b);
		expect(await a.memories()).toEqual({ m: "one" });
		expect(await b.memories()).toEqual({ m: "one" });
		expect(Object.keys(await srv.items())).toEqual(["memory:m"]);
	});

	it("is not heard again for a field that is not set", async () => {
		const { a, b } = pair();
		const value = { text: "one", since: 1, until: undefined };
		await a.put({ kind: "memory", id: "m", at: 1, value });
		await settle(a, b);
		expect(a.heard).toEqual([]);
		expect(b.heard).toHaveLength(1);
		expect(a.on.items.get("memory:m")?.props.value).not.toHaveProperty("until");
	});

	it("is refused once it has ended", async () => {
		const { a } = pair();
		await a.go();
		a.store.end();
		await expect(a.store.put(memory("m", "one", 1))).rejects.toThrow("closed");
		expect(a.on.items.size).toBe(0);
	});
});
