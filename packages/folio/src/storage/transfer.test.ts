import { afterEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../model/types";
import { MemoryKV } from "../versions/store/kv";
import { StoredVersionStore } from "../versions/store/versionStore";
import { type Archive, ArchiveError, readArchive } from "./archive";
import type { RecordPart } from "./parts";
import { createEditorStorage, memoryDriver } from "./storage";
import {
	createTransfer,
	type DocumentSource,
	type OwnPart,
	type RecordSource,
	TEXT,
	VERSIONS,
} from "./transfer";

afterEach(() => vi.unstubAllGlobals());

const PASSWORD = "correct horse";
const text = (id: string, words = id): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text: words }],
});
const data: RecordPart[] = [
	{ id: "a/marks", title: "Marks", records: [{ name: "a/marks" }] },
	{
		id: "a/memory",
		title: "Memory",
		records: [{ name: "a/settings", keys: ["memory/"] }],
	},
	{
		id: "a/usage",
		title: "Usage",
		optional: true,
		records: [{ name: "a/settings", keys: ["usage/"] }],
	},
	{ id: "a/keys", title: "Keys", secret: true, records: [{ name: "a/keys" }] },
];

function device(plugins = [{ name: "a", data }]) {
	const storage = createEditorStorage(memoryDriver());
	const texts = new Map<string, { title: string; blocks: Block[] }>();
	const store = new MemoryKV();
	const documents: DocumentSource = {
		list: async () => [...texts].map(([id, { title }]) => ({ id, title })),
		read: async (id) => texts.get(id)?.blocks ?? null,
		write: async (id, blocks, title) => void texts.set(id, { title, blocks }),
		remove: async (id) => void texts.delete(id),
		versions: async () => ({ store }),
	};
	let theme: unknown = "light";
	const settings: OwnPart = {
		id: "app/settings",
		title: "Settings",
		read: async () => theme,
		write: async (value) => {
			theme = value;
		},
	};
	const versions = new StoredVersionStore(store, {
		capture: (id) => ({ blocks: texts.get(id)?.blocks ?? [] }),
	});
	const values = async (name: string, doc?: string) =>
		Object.fromEntries(
			(await storage.collection<unknown>(name, { doc }).all()).map(
				({ key, value }) => [key, value],
			),
		);
	return {
		storage,
		texts,
		versions,
		values,
		documents,
		theme: () => theme,
		setTheme: (next: unknown) => {
			theme = next;
		},
		transfer: createTransfer({ storage, plugins, documents, own: [settings] }),
	};
}

async function full() {
	const from = device();
	const { storage, texts } = from;
	texts.set("one", { title: "One", blocks: [text("b1"), text("b2")] });
	texts.set("two", { title: "Two", blocks: [text("c1")] });
	await from.versions.create("one", { kind: "manual", name: "First" });
	const put = (name: string, key: string, value: unknown, doc?: string) =>
		storage
			.collection<unknown>(name, { doc, secret: name === "a/keys" })
			.put({ key, value, at: 1000 });
	await put("a/marks", "m1", { note: "x" }, "one");
	await put("a/marks", "m2", { note: "y" }, "two");
	await put("a/settings", "memory/1", "likes tea");
	await put("a/settings", "usage/1", 5);
	await put("a/keys", "k", "sk-secret");
	await put("gone/things", "t", 1);
	return from;
}

describe("a file", () => {
	it("has what is chosen, and the keys only when asked for", async () => {
		const { transfer } = await full();
		const { documents, parts } = await transfer.list();
		expect(documents.map(({ id }) => id)).toEqual(["one", "two"]);
		expect(parts.map(({ id, count, chosen }) => [id, count, chosen])).toEqual([
			[TEXT, 2, true],
			[VERSIONS, 1, true],
			["app/settings", 1, true],
			["a/marks", 2, true],
			["a/memory", 1, true],
			["a/usage", 1, false],
			["a/keys", 1, false],
			// Of a plugin that is not here.
			["gone/other", 1, true],
		]);
		const plain = await (await transfer.pack()).text();
		expect(plain).toContain("likes tea");
		expect(plain).not.toContain("sk-secret");
		expect(plain).not.toContain("usage/1");

		const one = await readArchive(
			await transfer.pack({ parts: ["a/marks"], documents: ["two"] }),
		);
		expect(one.records.map(({ key }) => key)).toEqual(["m2"]);
		const some = (await transfer.list({ documents: ["two"] })).parts;
		expect(some.map(({ id, count }) => [id, count]).slice(0, 3)).toEqual([
			[TEXT, 1],
			["app/settings", 1],
			["a/marks", 1],
		]);
		expect(one.documents).toEqual([{ id: "two", title: "Two" }]);
	});

	it("takes keys only with a password, and opens only with that", async () => {
		const { transfer } = await full();
		const parts = ["a/keys"];
		await expect(transfer.pack({ parts })).rejects.toMatchObject({
			code: "unsealed",
		});
		const file = await transfer.pack({ parts, password: PASSWORD });
		const words = await file.text();
		expect(words).not.toContain("sk-secret");
		expect(words).not.toContain("a/keys");
		await expect(readArchive(file)).rejects.toMatchObject({ code: "locked" });
		await expect(readArchive(file, "wrong")).rejects.toMatchObject({
			code: "password",
		});
		const { records } = await readArchive(file, PASSWORD);
		expect(records).toMatchObject([{ value: "sk-secret", secret: true }]);
	});

	it("says that a page without https cannot seal", async () => {
		const { transfer } = await full();
		vi.stubGlobal("crypto", {});
		await expect(transfer.pack({ password: PASSWORD })).rejects.toMatchObject({
			code: "insecure",
		});
	});

	it("is checked, as it can come from anywhere", async () => {
		for (const words of ["", "[]", "{}", '{"format":"other"}'])
			await expect(readArchive(words)).rejects.toBeInstanceOf(ArchiveError);
		await expect(
			readArchive('{"format":"yueditor-data","v":2}'),
		).rejects.toMatchObject({ code: "newer" });
		const record = { name: "a/marks", doc: "", key: "k", at: 1, value: 1 };
		const archive = await readArchive(
			JSON.stringify({
				format: "yueditor-data",
				v: 1,
				records: [
					record,
					{ ...record, name: "no name" },
					{ ...record, at: "x" },
					{ ...record, value: null },
					{ ...record, key: "future", at: 1e15 },
					null,
				],
				documents: [
					{ id: "a", title: 1, blocks: [text("x"), text("x")] },
					{ id: "a" },
					{ id: "b", blocks: [text("x")], versions: [{ info: {} }] },
				],
			}),
		);
		expect(archive.records.map(({ key }) => key)).toEqual(["k", "future"]);
		expect(archive.records[1].at).toBeLessThanOrEqual(Date.now());
		expect(archive.documents).toEqual([
			{ id: "a", title: "" },
			{ id: "b", title: "", blocks: [text("x")], versions: [] },
		]);
		expect(archive.skipped).toBe(7);
	});
});

describe("things of the application's own", () => {
	/** Stickers in a table of their own. `at` is not known for them. */
	function table(rows: Record<string, unknown> = {}) {
		const all = new Map(Object.entries(rows));
		const failsAt = { key: "" };
		const source: RecordSource = {
			name: "app/stickers",
			title: "Stickers",
			read: async () => [...all].map(([key, value]) => ({ key, value })),
			async write(records) {
				for (const { key, value } of records) {
					if (key === failsAt.key && value !== null) throw new Error("Full");
					if (value === null) all.delete(key);
					else all.set(key, value);
				}
			},
		};
		return { all, source, failsAt };
	}
	const transferOf = (
		source: RecordSource,
		storage = createEditorStorage(memoryDriver()),
	) => createTransfer({ storage, records: [source] });
	const fileOf = async (rows: Record<string, unknown>) =>
		readArchive(await transferOf(table(rows).source).pack());

	it("go out and in like those of a plugin", async () => {
		const archive = await fileOf({ fish: 1, cat: 2 });
		const ends = {
			add: { fish: "mine", dog: 3, cat: 2 },
			// Nobody knows which one is later: the one here.
			merge: { fish: "mine", dog: 3, cat: 2 },
			replace: { fish: 1, cat: 2 },
		};
		for (const mode of ["add", "merge", "replace"] as const) {
			const { all, source } = table({ fish: "mine", dog: 3 });
			const transfer = transferOf(source);
			const [part] = (await transfer.inspect(archive)).parts;
			expect(part).toMatchObject({ id: "app/stickers", count: 2, known: true });
			const { parts, undo } = await transfer.unpack(archive, {
				parts: { "app/stickers": mode },
			});
			expect(parts["app/stickers"]).toEqual(part.would[mode]);
			expect(Object.fromEntries(all)).toEqual(ends[mode]);
			await undo();
			expect(Object.fromEntries(all)).toEqual({ fish: "mine", dog: 3 });
		}
	});

	it("are put back when they fail halfway, with all the rest", async () => {
		const from = createEditorStorage(memoryDriver());
		await from.collection("a/marks").put({ key: "m", value: 1 });
		const archive = await readArchive(
			await transferOf(table({ cat: 1, dog: 2 }).source, from).pack(),
		);
		const { all, source, failsAt } = table({ fish: 1 });
		const storage = createEditorStorage(memoryDriver());
		failsAt.key = "dog";
		await expect(
			transferOf(source, storage).unpack(archive, {
				parts: { "app/stickers": "merge", "a/other": "merge" },
			}),
		).rejects.toThrow("Full");
		expect(Object.fromEntries(all)).toEqual({ fish: 1 });
		expect(await storage.records()).toEqual([]);
	});

	it("may be keys, and need a name", async () => {
		const secret = { ...table({ k: "sk-1" }).source, secret: true };
		const transfer = transferOf(secret);
		const parts = ["app/stickers"];
		expect((await transfer.list()).parts).toMatchObject([
			{ secret: true, chosen: false },
		]);
		await expect(transfer.pack({ parts })).rejects.toMatchObject({
			code: "unsealed",
		});
		expect(() => transferOf({ ...secret, name: "stickers" })).toThrow();
	});
});

describe("an import", () => {
	const everything = {
		[TEXT]: "add",
		[VERSIONS]: "add",
		"app/settings": "replace",
		"a/marks": "merge",
		"a/memory": "merge",
		"a/keys": "merge",
		"gone/other": "merge",
	} as const;
	const fileOf = async () => {
		const { transfer } = await full();
		const parts = (await transfer.list()).parts.map(({ id }) => id);
		return readArchive(
			await transfer.pack({ parts, password: PASSWORD }),
			PASSWORD,
		);
	};

	it("brings all of it to an empty device, and can be taken back", async () => {
		const archive = await fileOf();
		const to = device();
		const found = await to.transfer.inspect(archive);
		expect(found.documents.map(({ here }) => here)).toEqual(["none", "none"]);
		expect(found.parts.map(({ id }) => id)).toContain("gone/other");
		// Looking changes nothing.
		expect(await to.storage.records({ secrets: true })).toEqual([]);

		const { parts, undo } = await to.transfer.unpack(archive, {
			parts: everything,
		});
		expect(parts["a/marks"]).toMatchObject({ added: 2, removed: 0 });
		expect(to.texts.get("one")?.blocks).toEqual([text("b1"), text("b2")]);
		expect(await to.versions.list("one")).toMatchObject([{ name: "First" }]);
		expect(await to.values("a/marks", "one")).toEqual({ m1: { note: "x" } });
		expect(await to.values("a/keys")).toEqual({ k: "sk-secret" });
		// It is still a secret here.
		expect(JSON.stringify(await to.storage.records())).not.toContain("sk-");
		// Not chosen.
		expect(await to.values("a/settings")).toEqual({ "memory/1": "likes tea" });

		await undo();
		expect(to.texts.size).toBe(0);
		expect(await to.storage.records({ secrets: true })).toEqual([]);
	});

	it("adds, merges or replaces, and says before what it would do", async () => {
		const archive = await fileOf();
		const start = async () => {
			const to = device();
			const marks = to.storage.collection<unknown>("a/marks", { doc: "one" });
			await marks.put(
				{ key: "m1", value: { note: "older" }, at: 500 },
				{ key: "mine", value: { note: "mine" }, at: 500 },
			);
			const memory = to.storage.collection<unknown>("a/settings");
			await memory.put(
				{ key: "memory/1", value: "likes coffee", at: 2000 },
				{ key: "usage/9", value: 9, at: 2000 },
			);
			return to;
		};
		const ends = {
			add: {
				marks: { m1: { note: "older" }, mine: { note: "mine" } },
				memory: "likes coffee",
			},
			merge: {
				marks: { m1: { note: "x" }, mine: { note: "mine" } },
				memory: "likes coffee",
			},
			replace: { marks: { m1: { note: "x" } }, memory: "likes tea" },
		};
		for (const mode of ["add", "merge", "replace"] as const) {
			const to = await start();
			const before = await to.values("a/marks", "one");
			const { parts } = await to.transfer.inspect(archive);
			const { parts: did, undo } = await to.transfer.unpack(archive, {
				parts: { "a/marks": mode, "a/memory": mode },
			});
			for (const id of ["a/marks", "a/memory"])
				expect(parts.find((part) => part.id === id)?.would[mode]).toEqual(
					did[id],
				);
			expect(await to.values("a/marks", "one")).toEqual(ends[mode].marks);
			expect(await to.values("a/settings")).toEqual({
				"memory/1": ends[mode].memory,
				// Another part of the same collection.
				"usage/9": 9,
			});
			await undo();
			expect(await to.values("a/marks", "one")).toEqual(before);
			expect((await to.values("a/settings"))["memory/1"]).toBe("likes coffee");
		}
	});

	it("leaves a text that is here, unless it is to be replaced", async () => {
		const archive = await fileOf();
		const to = device();
		to.texts.set("one", { title: "Here", blocks: [text("h")] });
		const [one] = (await to.transfer.inspect(archive)).documents;
		expect(one.here).toBe("different");
		await to.transfer.unpack(archive, { parts: { [TEXT]: "add" } });
		expect(to.texts.get("one")?.blocks).toEqual([text("h")]);
		expect(to.texts.has("two")).toBe(true);
		const { undo } = await to.transfer.unpack(archive, {
			parts: { [TEXT]: "replace" },
		});
		expect(to.texts.get("one")?.blocks).toHaveLength(2);
		await undo();
		expect(to.texts.get("one")?.blocks).toEqual([text("h")]);
	});

	it("makes a copy of a document with all that belongs to it", async () => {
		const archive = await fileOf();
		const to = await full();
		const choice = {
			parts: everything,
			documents: { one: "copy", two: null },
		};
		await to.transfer.unpack(archive, choice);
		expect([...to.texts.keys()]).toEqual(["one", "two", "copy"]);
		expect(await to.values("a/marks", "copy")).toEqual({ m1: { note: "x" } });
		expect(await to.versions.list("copy")).toHaveLength(1);
		expect(await to.versions.list("one")).toHaveLength(1);
		// Once more: the versions are there already.
		await to.transfer.unpack(archive, choice);
		expect(await to.versions.list("copy")).toHaveLength(1);
	});

	it("puts everything back when a part fails", async () => {
		const archive = await fileOf();
		const to = device();
		const marks = to.storage.collection("a/marks", { doc: "one" });
		await marks.put({ key: "mine", value: 1 });
		const failing = createTransfer({
			storage: to.storage,
			plugins: [{ name: "a", data }],
			documents: to.documents,
			own: [
				{
					id: "app/settings",
					title: "",
					read: async () => "light",
					async write(value) {
						if (value !== "light") return;
						throw new Error("Not now");
					},
				},
			],
		});
		archive.own["app/settings"] = "light";
		await expect(
			failing.unpack(archive, { parts: everything }),
		).rejects.toThrow("Not now");
		expect(await to.values("a/marks", "one")).toEqual({ mine: 1 });
	});

	it("does not let a file say that a key is none", async () => {
		const to = device();
		const archive: Archive = await readArchive(
			JSON.stringify({
				format: "yueditor-data",
				v: 1,
				records: [{ name: "a/keys", doc: "", key: "k", at: 1, value: "sk-2" }],
			}),
		);
		const [part] = (await to.transfer.inspect(archive)).parts;
		expect(part).toMatchObject({ id: "a/keys", secret: true });
		await to.transfer.unpack(archive, { parts: { "a/keys": "merge" } });
		expect(await to.storage.records()).toEqual([]);
	});
});
