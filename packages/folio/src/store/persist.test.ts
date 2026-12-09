import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../model/types";
import { type KVStore, MemoryKV } from "../versions/store/kv";
import { createStorage } from "./persist";

const prefix = "test-document";
const legacyKey = `${prefix}:doc:v1`;

function paragraph(id: string, text = id): Block {
	return { id, type: "paragraph", props: {}, content: [{ text }] };
}

function setup() {
	const kv = new MemoryKV();
	const operations: string[] = [];
	let failingWrite: string | undefined;
	function record(operation: string) {
		operations.push(operation);
		if (operation === failingWrite) {
			failingWrite = undefined;
			throw new Error("write failed");
		}
	}
	const tracked: KVStore = {
		transaction: (stores, mode, run) =>
			kv.transaction(stores, mode, (tx) =>
				run({
					...tx,
					async put(store, key, value) {
						record(`put ${store}/${key}`);
						await tx.put(store, key, value);
					},
					async delete(store, key) {
						record(`delete ${store}/${key}`);
						await tx.delete(store, key);
					},
				}),
			),
	};
	const newStorage = () => createStorage(prefix, async () => tracked);
	return {
		storage: newStorage(),
		newStorage,
		operations,
		failAt: (operation: string) => {
			failingWrite = operation;
		},
	};
}

const legacy = new Map<string, string>();

beforeEach(() => {
	legacy.clear();
	vi.stubGlobal("window", {
		localStorage: {
			getItem: (key: string) => legacy.get(key) ?? null,
			setItem: (key: string, value: string) => legacy.set(key, value),
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("document persistence", () => {
	it("uses a same-order hint to write a changed block without reading untouched entries", async () => {
		const { storage, operations, newStorage } = setup();
		const blocks = [paragraph("a"), paragraph("b")];
		expect(await storage.saveDoc(blocks)).toBe(true);
		expect(operations.splice(0)).toEqual([
			"put blocks/a",
			"put blocks/b",
			"put catalog/order",
		]);

		const edited = paragraph("b", "edited");
		const next = new Proxy([blocks[0], edited], {
			get(target, key, receiver) {
				if (key === "0") throw new Error("scanned an unchanged block");
				return Reflect.get(target, key, receiver);
			},
		});
		expect(
			await storage.saveDoc(next, {
				previous: blocks,
				positions: new Map([["b", 1]]),
			}),
		).toBe(true);
		expect(operations).toEqual(["put blocks/b"]);
		expect(await newStorage().loadDoc()).toEqual([blocks[0], edited]);
		expect(legacy.has(legacyKey)).toBe(false);
	});

	it("writes only the order when moving blocks and deletes removed records", async () => {
		const { storage, operations, newStorage } = setup();
		const [a, b, c] = [paragraph("a"), paragraph("b"), paragraph("c")];
		const blocks = [a, b];
		expect(await storage.saveDoc(blocks)).toBe(true);
		operations.length = 0;

		const moved = [b, a];
		expect(
			await storage.saveDoc(moved, {
				previous: blocks,
				positions: new Map([["b", 0]]),
			}),
		).toBe(true);
		expect(operations.splice(0)).toEqual(["put catalog/order"]);

		const replaced = [b, c];
		expect(
			await storage.saveDoc(replaced, {
				previous: moved,
				positions: new Map([
					["a", -1],
					["c", 1],
				]),
			}),
		).toBe(true);
		expect(operations.splice(0)).toEqual([
			"put blocks/c",
			"delete blocks/a",
			"put catalog/order",
		]);
		expect(await storage.saveDoc(replaced.slice())).toBe(true);
		expect(operations).toEqual([]);
		expect(await newStorage().loadDoc()).toEqual(replaced);
	});

	it("rolls back failed saves and diffs a queued snapshot against the durable state", async () => {
		const { storage, newStorage, operations, failAt } = setup();
		const blocks = [paragraph("a"), paragraph("b")];
		const edited = paragraph("a", "edited");
		const first = [edited, paragraph("c")];
		const second = [edited, paragraph("c", "edited next")];
		expect(await storage.saveDoc(blocks)).toBe(true);

		failAt("put catalog/order");
		const failed = storage.saveDoc(first);
		const readBetween = newStorage().loadDoc();
		const retry = storage.saveDoc(second, {
			previous: first,
			positions: new Map([["c", 1]]),
		});
		expect(await failed).toBe(false);
		expect(await readBetween).toEqual(blocks);
		expect(await retry).toBe(true);
		expect(await newStorage().loadDoc()).toEqual(second);

		operations.length = 0;
		expect(await storage.saveDoc(first)).toBe(true);
		expect(operations).toEqual(["put blocks/c"]);
	});

	it("refreshes the baseline after another adapter saves to the same key", async () => {
		const { storage, newStorage, operations } = setup();
		const blocks = [paragraph("a"), paragraph("b")];
		expect(await storage.saveDoc(blocks)).toBe(true);
		expect(await newStorage().saveDoc([paragraph("c")])).toBe(true);
		operations.length = 0;

		const edited = [blocks[0], paragraph("b", "edited")];
		expect(
			await storage.saveDoc(edited, {
				previous: blocks,
				positions: new Map([["b", 1]]),
			}),
		).toBe(true);
		expect(operations).toEqual([
			"put blocks/a",
			"put blocks/b",
			"delete blocks/c",
			"put catalog/order",
		]);
		expect(await newStorage().loadDoc()).toEqual(edited);
	});

	it("migrates legacy blocks once and preserves the localStorage draft", async () => {
		const { storage, newStorage, operations } = setup();
		const blocks = [paragraph("old-a"), paragraph("old-b")];
		const original = JSON.stringify({ blocks, updatedAt: 123 });
		legacy.set(legacyKey, original);

		const first = storage.loadDoc();
		const second = newStorage().loadDoc();
		expect(await Promise.all([first, second])).toEqual([blocks, blocks]);
		expect(operations).toEqual([
			"put blocks/old-a",
			"put blocks/old-b",
			"put catalog/order",
		]);
		expect(legacy.get(legacyKey)).toBe(original);

		const edited = [paragraph("new")];
		expect(await storage.saveDoc(edited)).toBe(true);
		expect(await newStorage().loadDoc()).toEqual(edited);
		expect(legacy.get(legacyKey)).toBe(original);
	});
});
