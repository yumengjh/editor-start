import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServerCore } from "../../../server/src/core";
import { createFetchHandler } from "../../../server/src/fetch";
import { createMemoryStorage } from "../../../server/src/storage/memory";
import type { Block } from "../model/types";
import { EditorStore } from "../store/store";
import { fakeBlobs } from "./blobs.fixture";
import type { SyncStatus } from "./http";
import {
	createLibrarySync,
	type LibraryItem,
	type LibrarySync,
	type LibrarySyncOptions,
	type SyncState,
} from "./library";
import { HttpError } from "./request";
import { createVault, createVaultCodec, type VaultKeys } from "./vault";

/** Set while the tests run a second time, with all that is sent sealed. */
let keys: VaultKeys | null = null;

const p = (id: string, text: string): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const textOf = (blocks: readonly Block[] | undefined) =>
	blocks?.map((b) => b.content?.[0]?.text ?? "").join(" | ");

function server(policy = {}) {
	/** Every request that was answered, to make a server in the same state. */
	type Log = { path: string; init: RequestInit }[];
	const start = () => {
		const core = createServerCore<undefined>({
			storage: createMemoryStorage(),
			authorize: () => true,
			policy,
		});
		return { core, handle: createFetchHandler(core, { prefix: "/api" }) };
	};
	let running = start();
	let log: Log = [];
	const blobs = fakeBlobs();
	const srv = {
		get core() {
			return running.core;
		},
		online: true,
		requests: [] as string[],
		/** Called before a request is answered; may throw. */
		before: null as ((path: string) => void) | null,
		fetch: (async (input, init) => {
			if (!srv.online) throw new TypeError("Failed to fetch");
			const url = new URL(String(input), "http://host");
			srv.requests.push(`${init?.method} ${url.pathname.slice(10)}`);
			srv.before?.(url.pathname);
			const file = await blobs.handle(new Request(url, init));
			if (file) return file;
			if (init?.method === "POST") log.push({ path: url.href, init });
			return running.handle(new Request(url, init));
		}) as typeof fetch,
		copy: () => [...log],
		async restore(backup: Log | null) {
			running = start();
			log = backup ?? [];
			for (const { path, init } of log)
				await running.handle(new Request(path, init));
		},
	};
	return srv;
}

interface Note {
	folder: string;
	updatedAt: number;
	pinned?: boolean;
}

/** An application on one device: notes in folders. */
class Device {
	folders = new Map<string, { name: string }>();
	notes = new Map<string, Note>();
	texts = new Map<string, Block[]>();
	/** Written as JSON would be lost: a real store clones as well. */
	private kept = new Map<string, unknown>();
	private sync: LibrarySync | null = null;
	/** Makes conflict copies, and what it was told about them. */
	copies = false;
	told: string[][] = [];
	/** More options, and what it said about itself. */
	extra: Partial<LibrarySyncOptions> = {};
	said: SyncStatus[] = [];
	/** Stops saving, as when the application is ended. */
	dead = false;
	static clock = 1000;

	constructor(
		readonly srv: ReturnType<typeof server>,
		readonly name: string,
	) {}

	private state(): SyncState {
		return {
			get: async (key) => structuredClone(this.kept.get(key)),
			set: async (key, value) => {
				if (!this.dead) this.kept.set(key, structuredClone(value));
			},
			delete: async (key) => void this.kept.delete(key),
		};
	}

	forgetState() {
		this.kept.clear();
	}

	start() {
		this.dead = false;
		this.sync = createLibrarySync({
			url: "/api",
			fetch: this.srv.fetch,
			pushDelay: 60_000,
			pullInterval: 0,
			codec: keys
				? createVaultCodec({ url: "/api", fetch: this.srv.fetch, keys })
				: undefined,
			conflicts: this.copies ? "copy" : "merge",
			state: this.state(),
			onStatus: (status) => this.said.push(status),
			...this.extra,
			host: {
				items: () => this.items(),
				put: async ({ id, type, props }, blocks) => {
					if (this.dead) throw new Error("ended");
					if (type === "folder")
						this.folders.set(id, props as { name: string });
					else {
						this.notes.set(id, props as unknown as Note);
						if (blocks) this.texts.set(id, blocks);
					}
				},
				remove: async (ids) => {
					if (this.dead) throw new Error("ended");
					for (const id of ids) this.erase(id, false);
				},
				read: async (id) => this.texts.get(id) ?? null,
				conflict: async (id, blocks, changed) => {
					this.write(`${id}-${this.name}`, ...blocks);
					this.told.push(changed.map((block) => block.id));
				},
			},
		});
		return this.sync;
	}

	stop() {
		this.sync?.destroy();
		this.sync = null;
	}

	items(): LibraryItem[] {
		return [
			...[...this.folders].map(([id, props]) => ({
				id,
				type: "folder",
				props,
			})),
			...[...this.notes].map(([id, props]) => ({
				id,
				type: "note",
				props: { ...props },
				version: props.updatedAt,
			})),
		];
	}

	write(id: string, ...blocks: Block[]) {
		const old = this.notes.get(id) ?? { folder: "f", updatedAt: 0 };
		this.texts.set(id, blocks);
		this.notes.set(id, { ...old, updatedAt: ++Device.clock });
		this.sync?.changed();
	}

	set(id: string, part: Partial<Note>) {
		this.notes.set(id, { ...(this.notes.get(id) as Note), ...part });
		this.sync?.changed();
	}

	/** Open a note in an editor that saves at once. */
	async edit(id: string) {
		const sync = this.sync ?? this.start();
		const opened = sync.open(id);
		const store = new EditorStore(this.texts.get(id) ?? [p("0", "")]);
		const session = opened.sync.connect(store);
		store.subscribeChanges(({ origin }) => {
			if (origin === "remote" && this.notes.has(id))
				this.texts.set(id, store.state.blocks);
			else if (origin === "remote") throw new Error(`${id} is not there`);
			else this.write(id, ...store.state.blocks);
		});
		await sync.sync();
		const close = () => {
			session.destroy();
			opened.close();
		};
		return { id, store, session, close };
	}

	erase(id: string, own = true) {
		this.folders.delete(id);
		this.notes.delete(id);
		this.texts.delete(id);
		if (own) this.sync?.changed();
	}

	async go() {
		await (this.sync ?? this.start()).sync();
	}

	text(id: string) {
		return textOf(this.texts.get(id));
	}

	/** Everything, to compare two devices. */
	all() {
		const sorted = <T>(map: Map<string, T>) =>
			Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
		return {
			folders: sorted(this.folders),
			notes: sorted(this.notes),
			texts: sorted(this.texts),
		};
	}
}

const devices: Device[] = [];
function pair(srv = server()) {
	const a = new Device(srv, "a");
	const b = new Device(srv, "b");
	devices.push(a, b);
	return { srv, a, b };
}
afterEach(() => {
	vi.restoreAllMocks();
	for (const device of devices.splice(0)) device.stop();
});
/** The documents on the server that are not empty, besides the index. */
async function stored(srv: ReturnType<typeof server>) {
	const names = new Set(srv.requests.map((each) => each.split(/[ /]/)[1]));
	names.delete("index");
	const all = await Promise.all(
		[...names].map((name) => srv.core.getDocument(name)),
	);
	return all.flatMap((doc) => (doc?.blocks.length ? [doc.blocks] : []));
}
/** Until neither has anything new for the other. */
async function settle(...all: Device[]) {
	for (let i = 0; i < 3; i++) for (const device of all) await device.go();
}

describe.each(["plain", "sealed"])("library sync, %s", (way) => {
	beforeAll(async () => {
		const { fetch } = server();
		keys =
			way === "sealed" ? await createVault({ url: "/api", fetch }, "x") : null;
	});

	it("makes a copy of what was here instead, when told so", async () => {
		const { a, b } = pair();
		a.copies = b.copies = true;
		a.write("n", p("1", "one"), p("2", "two"), p("3", "three"));
		await settle(a, b);
		b.stop();
		a.write("n", p("1", "one a"), p("2", "two a"), p("3", "three"));
		b.write("n", p("1", "one"), p("2", "two b"), p("3", "three b"));
		await settle(a, b);
		expect(b.told).toEqual([["2"]]);
		expect(a.text("n")).toBe("one a | two a | three b");
		// With what came from the server without a conflict.
		expect(a.text("n-b")).toBe("one a | two b | three b");
		expect(b.all()).toEqual(a.all());

		// One in an editor, where writing goes on while the copy is kept.
		const { store, session } = await b.edit("n");
		store.update("1", () => p("1", "one b"));
		a.write("n", p("1", "one c"), p("2", "two a"), p("3", "three b"));
		await a.go();
		await session.flush();
		await settle(a, b);
		expect(a.text("n")).toBe("one c | two a | three b");
		expect(a.text("n-b")).toBe("one b | two a | three b");
		expect(b.all()).toEqual(a.all());
	});

	it("brings notes and folders to another device, then only what changed", async () => {
		const { srv, a, b } = pair();
		a.folders.set("f", { name: "Folder" });
		a.write("one", p("1", "first"), p("2", "second"));
		a.write("two", p("3", "other"));
		await a.go();
		await b.go();
		expect(b.all()).toEqual(a.all());

		await settle(a, b);
		srv.requests.length = 0;
		await b.go();
		// Nothing new is one question, however many notes there are.
		expect(srv.requests).toEqual(["GET index/changes"]);

		a.write("one", p("1", "first!"), p("2", "second"));
		a.set("two", { pinned: true });
		await a.go();
		srv.requests.length = 0;
		await b.go();
		expect(b.text("one")).toBe("first! | second");
		expect(b.notes.get("two")?.pinned).toBe(true);
		expect(srv.requests.some((each) => /POST|two\./.test(each))).toBe(false);
		expect(b.all()).toEqual(a.all());
	});

	it("merges what two devices changed while apart", async () => {
		const { a, b } = pair();
		a.write("n", p("1", "one"), p("2", "two"), p("3", "three"));
		await settle(a, b);
		b.stop();
		a.write("n", p("1", "one a"), p("2", "two a"), p("3", "three"));
		a.set("n", { pinned: true });
		b.write("n", p("1", "one"), p("2", "two b"), p("3", "three b"));
		b.set("n", { folder: "g" });
		await settle(a, b);
		expect(a.text("n")).toBe("one a | two a | two b | three b");
		expect(b.all()).toEqual(a.all());
		// Different properties: both stay.
		expect(a.notes.get("n")).toMatchObject({ pinned: true, folder: "g" });
	});

	it("removes a note everywhere, and its text from the server", async () => {
		const { srv, a, b } = pair();
		a.folders.set("f", { name: "Folder" });
		a.write("n", p("1", "secret"));
		await settle(a, b);
		b.erase("n");
		b.erase("f");
		await settle(b, a);
		expect(a.all()).toEqual({ folders: {}, notes: {}, texts: {} });
		expect(await stored(srv)).toEqual([]);
		// Made again with the same id, by an undo.
		a.write("n", p("1", "back"));
		await settle(a, b);
		expect(b.text("n")).toBe("back");
	});

	it("puts a property together as the application says, and only that one", async () => {
		const { a, b } = pair();
		for (const device of [a, b])
			device.extra = {
				combine: (name, _base, mine, theirs) =>
					name === "folder" ? [mine, theirs].sort().join("+") : undefined,
			};
		a.write("n", p("1", "text"));
		await settle(a, b);
		a.set("n", { folder: "x", pinned: true, updatedAt: ++Device.clock });
		b.set("n", { folder: "y", pinned: false, updatedAt: ++Device.clock });
		await settle(a, b);
		expect(b.all()).toEqual(a.all());
		expect(a.notes.get("n")).toMatchObject({ folder: "x+y", pinned: false });
	});

	it("does not take a wrong password for a lost connection", async () => {
		const { srv, a, b } = pair();
		if (!keys) return;
		a.write("n", p("1", "text"));
		await a.go();
		const vault = await createVault(
			{ url: "/api", fetch: server().fetch },
			"another one",
		);
		b.extra = {
			codec: createVaultCodec({ url: "/api", fetch: srv.fetch, keys: vault }),
		};
		vi.spyOn(console, "error").mockImplementation(() => {});
		await b.go().catch(() => {});
		expect(b.said.at(-1)).toBe("error");
	});

	it("says so when the key is refused and nothing is to be sent", async () => {
		const { srv, a } = pair();
		a.write("n", p("1", "text"));
		await a.go();
		expect(a.said.at(-1)).toBe("synced");
		srv.before = () => {
			throw new HttpError(401, "key", "No key");
		};
		await expect(a.go()).rejects.toThrow("No key");
		expect(a.said.at(-1)).toBe("error");
		srv.before = null;
		await a.go();
		expect(a.said.at(-1)).toBe("synced");
	});

	it("syncs a note without any text", async () => {
		const { a, b } = pair();
		a.write("n");
		await settle(a, b);
		expect(b.all()).toEqual(a.all());
		b.write("n", p("1", "now there is some"));
		await settle(b, a);
		expect(a.text("n")).toBe("now there is some");
	});

	it("keeps a note that was written in after it was removed elsewhere", async () => {
		const { srv, a, b } = pair();
		a.write("n", p("1", "one"), p("2", "two"));
		await settle(a, b);
		a.erase("n");
		b.write("n", p("1", "one"), p("2", "two, and more"));
		await a.go();
		await settle(b, a);
		expect(b.text("n")).toBe("one | two, and more");
		expect(a.all()).toEqual(b.all());
		// Under its old name nothing is left.
		expect(await stored(srv)).toHaveLength(1);
	});

	it("keeps the text of a note whose title changed as it was removed elsewhere", async () => {
		for (const first of ["remover", "other"]) {
			const { srv, a, b } = pair();
			a.write("n", p("1", "one"), p("2", "two"));
			await settle(a, b);
			a.erase("n");
			b.set("n", { folder: "renamed" });
			await settle(...(first === "remover" ? [a, b] : [b, a]));
			expect(a.text("n"), first).toBe("one | two");
			expect(a.notes.get("n")?.folder, first).toBe("renamed");
			expect(b.all(), first).toEqual(a.all());
			expect(await stored(srv), first).toHaveLength(1);
		}
	});

	it("keeps an open note that is written in while it is removed elsewhere", async () => {
		const { a, b } = pair();
		a.write("n", p("1", "one"), p("2", "two"));
		await settle(a, b);
		const { store, session } = await b.edit("n");
		store.update("2", () => p("2", "two by b"));
		a.erase("n");
		await a.go();
		// The editor asks on its own, when its window comes to the front.
		await session.pull();
		expect(textOf(store.state.blocks)).toBe("one | two by b");
		await settle(b, a);
		store.update("1", () => p("1", "and on"));
		await settle(b, a);
		expect(a.text("n")).toBe("and on | two by b");
		expect(textOf(store.state.blocks)).toBe("and on | two by b");
		expect(b.all()).toEqual(a.all());
	});

	it("loses nothing when the server loses everything, or goes back to a backup", async () => {
		const { srv, a, b } = pair();
		a.folders.set("f", { name: "Folder" });
		a.write("n", p("1", "old"), p("2", "two"));
		a.write("m", p("3", "em"));
		await settle(a, b);
		const backup = srv.copy();
		a.write("n", p("1", "newer"), p("2", "two"));
		a.write("later", p("4", "after the backup"));
		a.folders.set("g", { name: "Another" });
		await settle(a, b);
		for (let i = 0; i < 5; i++) {
			a.set("m", { pinned: i % 2 === 0 });
			await a.go();
		}
		await settle(b);

		await srv.restore(backup);
		await settle(b, a);
		expect(a.text("n")).toContain("newer");
		expect(a.text("later")).toBe("after the backup");
		expect(a.text("m")).toBe("em");
		expect(await stored(srv)).toHaveLength(3);
		expect([...a.folders.keys()].sort()).toEqual(["f", "g"]);
		expect(b.all()).toEqual(a.all());

		const before = a.all();
		await srv.restore(null);
		await settle(a, b);
		expect(a.all()).toEqual(before);
		expect(b.all()).toEqual(before);
		const c = new Device(srv, "c");
		devices.push(c);
		await settle(c);
		expect(c.all()).toEqual(before);
	});

	it("works offline and sends it later, also after a restart", async () => {
		const { srv, a, b } = pair();
		a.write("n", p("1", "one"));
		await settle(a, b);
		srv.online = false;
		a.write("n", p("1", "one"), p("2", "written on the train"));
		a.write("m", p("3", "new there"));
		a.erase("x");
		await expect(a.go()).rejects.toThrow();
		a.stop();
		a.write("n", p("1", "one"), p("2", "written on the train"), p("4", "end"));
		srv.online = true;
		await settle(a, b);
		expect(b.text("n")).toBe("one | written on the train | end");
		expect(b.all()).toEqual(a.all());
		expect(b.notes.size).toBe(2);
	});

	it("never loses a note when it is ended at any moment", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (let end = 1; end < 40; end++) {
			const { srv, a, b } = pair();
			a.folders.set("f", { name: "Folder" });
			a.write("n", p("1", "one"), p("2", "two"));
			a.write("m", p("3", "em"));
			await settle(a, b);
			a.write("n", p("1", "one, by a"), p("2", "two"));
			a.write("new", p("9", "new by a"));
			a.erase("m");
			await a.go();
			b.write("n", p("1", "one"), p("2", "two, by b"));
			b.write("own", p("8", "new by b"));
			// Everything b saves from the nth request on is lost.
			let left = end;
			srv.before = () => {
				if (--left === 0) b.dead = true;
				if (left <= 0) throw new TypeError("Failed to fetch");
			};
			await b.go().catch(() => {});
			b.stop();
			srv.before = null;
			await settle(b, a);
			const where = `ended at request ${end}`;
			expect(b.all(), where).toEqual(a.all());
			expect(a.text("n"), where).toBe("one, by a | two, by b");
			expect(Object.keys(a.all().notes), where).toEqual(["n", "new", "own"]);
			if (left > 0) break;
		}
	});

	it("joins two libraries that were never synced, and one whose memory is gone", async () => {
		const { a, b } = pair();
		a.folders.set("fa", { name: "Of a" });
		a.write("na", p("1", "by a"));
		b.folders.set("fb", { name: "Of b" });
		b.write("nb", p("2", "by b"));
		await settle(a, b);
		expect(a.all()).toEqual(b.all());
		expect(a.notes.size).toBe(2);

		b.stop();
		b.forgetState();
		b.write("na", p("1", "by b now"));
		await settle(b, a);
		// Which one is newer cannot be known: both.
		expect(a.text("na")).toBe("by a | by b now");
		expect(a.all()).toEqual(b.all());
		expect(a.folders.size).toBe(2);
	});

	it("follows an open document while it is written in", async () => {
		const { a, b } = pair();
		a.write("n", p("1", "one"), p("2", "two"));
		await settle(a, b);
		const { store, close } = await b.edit("n");

		store.update("2", () => p("2", "two by b"));
		a.write("n", p("1", "one by a"), p("2", "two"));
		await a.go();
		await b.go();
		expect(textOf(store.state.blocks)).toBe("one by a | two by b");
		await a.go();
		expect(a.text("n")).toBe("one by a | two by b");

		// A new note, connected before there is anything to keep.
		const fresh = await b.edit("new");
		fresh.store.update("0", () => p("0", "just started"));
		await settle(b, a);
		expect(a.text("new")).toBe("just started");
		fresh.close();

		// Closed with something still to send.
		store.update("1", () => p("1", "last words"));
		close();
		await settle(b, a);
		expect(a.text("n")).toBe("last words | two by b");
		expect(b.all()).toEqual(a.all());
	});

	it("sends a large document in parts, in order", async () => {
		const { srv, a, b } = pair(
			server({ maxPushBytes: 6000, maxChangesPerPush: 30, maxPullLimit: 25 }),
		);
		const blocks = Array.from({ length: 200 }, (_, i) =>
			p(`b${i}`, `${i} ${"字".repeat(i % 60)}`),
		);
		a.write("n", ...blocks);
		await settle(a, b);
		expect(b.texts.get("n")).toEqual(blocks);
		// Turned around, with edits: moves and puts over many pushes.
		const turned = blocks
			.map((block, i) => (i % 7 ? block : p(block.id, `edited ${i}`)))
			.reverse();
		a.write("n", ...turned);
		await settle(a, b);
		expect(b.texts.get("n")).toEqual(turned);
		const [there] = await stored(srv);
		if (keys)
			expect(there.map(({ id }) => id)).toEqual(turned.map((b) => b.id));
		else expect(there).toEqual(turned);
	});

	it("says when one document is refused, and syncs the others", async () => {
		const { a, b } = pair(server({ maxBlockBytes: 500 }));
		// Something that sealing does not make smaller.
		const noise = Array.from(
			{ length: 600 },
			(_, i) => ((i * i * i) % 1009) ** 2,
		);
		a.write("big", p("1", noise.join("").slice(0, 1600)));
		a.write("small", p("2", "fine"));
		await expect(a.go()).rejects.toMatchObject({ status: 413 });
		await b.go();
		expect([...b.notes.keys()]).toEqual(["small"]);
		a.write("big", p("1", "short now"));
		await settle(a, b);
		expect(b.all()).toEqual(a.all());
	});

	/** Three devices do 120 random things, some of them ended in the middle. */
	async function anything(seed: number, erase: boolean, copies = false) {
		let state = seed;
		const pick = (n: number) => {
			state = (state * 1103515245 + 12345) & 0x7fffffff;
			return Math.floor((state / 0x7fffffff) * n) % n;
		};
		const srv = server();
		const all = ["a", "b", "c"].map((name) => new Device(srv, name));
		devices.push(...all);
		for (const device of all) device.copies = copies;
		const written: string[] = [];
		const editors = new Map<Device, Awaited<ReturnType<Device["edit"]>>>();
		const close = (device: Device) => {
			editors.get(device)?.close();
			editors.delete(device);
		};
		for (let step = 0; step < 120; step++) {
			const device = all[pick(3)];
			const id = `n${pick(6)}`;
			const kind = pick(14);
			const blocks = [...(device.texts.get(id) ?? [])];
			const editor = editors.get(device);
			const text = `s${step}`;
			const open = editor?.id === id;
			if (kind < 5 && !open) {
				const at = pick(blocks.length + 1);
				if (erase && pick(3) && blocks[at]) blocks[at] = p(blocks[at].id, text);
				else {
					blocks.splice(at, 0, p(`${device.name}${step}`, text));
					written.push(text);
				}
				device.write(id, ...blocks);
			} else if (kind < 7 && editor) {
				const { store } = editor;
				const now = store.state.blocks;
				const next = p(`${device.name}${step}`, text);
				const at = pick(now.length + 1);
				store.commit([...now.slice(0, at), next, ...now.slice(at)]);
				written.push(text);
			} else if (kind === 7 && erase && !open && device.notes.has(id))
				device.erase(id);
			else if (kind === 8 && device.notes.has(id))
				device.set(id, { pinned: pick(2) === 1, folder: `f${pick(3)}` });
			else if (kind === 9) {
				close(device);
				device.stop();
			} else if (kind === 10) {
				close(device);
				if (device.notes.has(id)) editors.set(device, await device.edit(id));
			} else if (kind === 11) {
				// Ended while it syncs, some requests from now.
				close(device);
				let left = 1 + pick(12);
				srv.before = () => {
					if (--left <= 0) device.dead = true;
					if (left <= 0) throw new TypeError("Failed to fetch");
				};
				await device.go().catch(() => {});
				device.stop();
				device.dead = false;
				srv.before = null;
			} else await device.go();
		}
		// An open note is as it was saved, also one that was removed elsewhere.
		for (const [device, { id, store }] of editors)
			if (device.texts.has(id))
				expect(store.state.blocks, `seed ${seed}`).toEqual(
					device.texts.get(id),
				);
		for (const device of all) close(device);
		await settle(...all);
		expect(all[1].all(), `seed ${seed}`).toEqual(all[0].all());
		expect(all[2].all(), `seed ${seed}`).toEqual(all[0].all());
		if (erase) return;
		const kept = [...all[0].texts.values()].flat().map((b) => textOf([b]));
		// Nothing was removed: all is there, once.
		expect(kept.sort(), `seed ${seed}`).toEqual(written.sort());
	}

	const SEEDS = Number(process.env.SEEDS ?? 5);
	const FROM = Number(process.env.FROM ?? 1);
	it("random edits on three devices end up the same everywhere", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (let seed = FROM; seed < FROM + SEEDS; seed++)
			await anything(seed, true);
	});
	it("random edits with conflict copies end up the same everywhere", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (let seed = FROM; seed < FROM + SEEDS; seed++)
			await anything(seed, true, true);
	}, 30_000);
	it("random additions on three devices are all kept", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (let seed = FROM; seed < FROM + SEEDS; seed++)
			await anything(seed, false);
	}, 30_000);
});
