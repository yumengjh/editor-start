import { expect, it } from "vitest";
import type { Block } from "../../model/types";
import { hashBlock, hashBlocks } from "../canonical";
import {
	buildManifest,
	getManifestNode,
	MemoryNodeStore,
	manifestEntries,
} from "../manifest";
import { type KVStore, MemoryKV } from "./kv";
import { StoredVersionStore } from "./versionStore";

function paragraph(id: string, text: string): Block {
	return { id, type: "paragraph", props: {}, content: [{ text }] };
}

it("stores version metadata and pages by creation time even after a cursor is deleted", async () => {
	let current = [paragraph("a", "first")];
	let now = 100;
	const kv = new MemoryKV();
	const store = new StoredVersionStore(kv, {
		now: () => now,
		capture: () => ({
			blocks: current,
			frontier: new Uint8Array([0, 255]),
			contributors: ["alice", "bob", "alice"],
		}),
	});
	const first = await store.create("doc", {
		kind: "manual",
		name: "First",
		note: "note",
		createdBy: "alice",
	});
	current = [paragraph("a", "second")];
	const second = await store.create("doc", { kind: "auto", trigger: "idle" });
	now++;
	const third = await store.create("doc", { kind: "manual" });
	await store.create("other-doc", { kind: "manual" });
	expect(first).toMatchObject({
		name: "First",
		note: "note",
		createdBy: "alice",
		contributors: ["alice", "bob"],
		frontier: new Uint8Array([0, 255]),
		stats: { blocks: 1, chars: 5 },
	});
	expect(await store.list("doc", { limit: 2 })).toEqual([third, second]);
	expect(await store.list("doc", { before: second.id })).toEqual([first]);
	await store.remove(second.id);
	await store.remove(second.id);
	expect(await store.list("doc", { before: second.id })).toEqual([first]);
	await expect(store.manifest(second.id)).rejects.toThrow(
		"Missing version store record",
	);
	expect(await store.list("doc")).toEqual([third, first]);
});

it("deduplicates canonical content across IDs, documents, and automatic saves", async () => {
	const first = paragraph("a", "shared");
	const second = paragraph("b", "shared");
	const kv = new MemoryKV();
	const store = new StoredVersionStore(kv, {
		capture: () => ({ blocks: [first, second] }),
	});
	const initial = await store.create("doc", { kind: "manual" });
	const duplicate = await store.create("doc", {
		kind: "auto",
		trigger: "session-end",
	});
	const manual = await store.create("doc", {
		kind: "manual",
		name: "Milestone",
	});
	const other = await store.create("other", { kind: "manual" });
	const hash = await hashBlock(first);
	expect(duplicate).toEqual(initial);
	expect([manual.root, other.root]).toEqual([initial.root, initial.root]);
	expect((await store.list("doc")).map((version) => version.id)).toEqual([
		manual.id,
		initial.id,
	]);
	expect(
		await kv.transaction(["blocks", "nodes"], "readonly", async (tx) => [
			await tx.keys("blocks"),
			await tx.keys("nodes"),
		]),
	).toEqual([[hash], [initial.root]]);
	expect(await store.blocks([hash, "absent", hash])).toEqual(
		new Map([
			[hash, { type: "paragraph", props: {}, content: [{ text: "shared" }] }],
		]),
	);
});

it("persists the exact fresh-build root after sparse changes and shares untouched pages", async () => {
	const kv = new MemoryKV();
	let current = Array.from({ length: 4000 }, (_, i) =>
		paragraph(`b-${i}`, "part"),
	);
	let nodeWrites = 0;
	const counted: KVStore = {
		transaction(stores, mode, run) {
			return kv.transaction(stores, mode, (tx) =>
				run({
					...tx,
					put(store, key, value) {
						if (store === "nodes") nodeWrites++;
						return tx.put(store, key, value);
					},
				}),
			);
		},
	};
	const store = new StoredVersionStore(counted, {
		capture: () => ({ blocks: current }),
	});
	const before = await store.create("doc", { kind: "manual" });
	const initialWrites = nodeWrites;
	nodeWrites = 0;
	current = current.slice();
	current[500] = paragraph(current[500].id, "modified");
	current.splice(1500, 0, paragraph("new", "new"));
	const [moved] = current.splice(2500, 1);
	current.splice(3200, 0, moved);
	const after = await store.create("doc", { kind: "manual" });
	const hashes = await hashBlocks(current);
	const expected = current.map(({ id }, i) => ({ id, hash: hashes[i] }));
	const fresh = await buildManifest(new MemoryNodeStore(), expected);
	expect(after.root).toBe(fresh.hash);
	expect(nodeWrites).toBeLessThan(initialWrites / 3);
	const reopened = new StoredVersionStore(kv, {
		capture: () => ({ blocks: current }),
	});
	const loaded = await reopened.loadManifests([before.id, after.id]);
	expect(Array.from(manifestEntries(loaded.store, loaded.roots[1]))).toEqual(
		expected,
	);
});

it("serializes concurrent same-root automatic saves from independent stores", async () => {
	const kv = new MemoryKV();
	const options = {
		capture: () => ({ blocks: [paragraph("block", "same")] }),
		now: () => 0,
	};
	const a = new StoredVersionStore(kv, options);
	const b = new StoredVersionStore(kv, options);
	const [left, right] = await Promise.all([
		a.create("doc", { kind: "auto", trigger: "idle" }),
		b.create("doc", { kind: "auto", trigger: "session-end" }),
	]);
	expect(left).toEqual(right);
	expect(await a.list("doc")).toEqual([left]);
});

it("prunes auto versions by retention and rolls back an interrupted cross-document sweep", async () => {
	let now = 0;
	let current = [paragraph("a", "old")];
	let failSweep = false;
	let swept = 0;
	const kv = new MemoryKV();
	const faulted: KVStore = {
		transaction(stores, mode, run) {
			return kv.transaction(stores, mode, (tx) =>
				run({
					...tx,
					async delete(store, key) {
						await tx.delete(store, key);
						if (
							failSweep &&
							(store === "nodes" || store === "blocks") &&
							++swept === 2
						) {
							throw new Error("Interrupted sweep");
						}
					},
				}),
			);
		},
	};
	const store = new StoredVersionStore(faulted, {
		capture: () => ({ blocks: current }),
		now: () => now,
	});
	const oldest = await store.create("doc", { kind: "auto", trigger: "idle" });
	now++;
	current = [paragraph("a", "middle")];
	const middle = await store.create("doc", { kind: "auto", trigger: "idle" });
	const briefly = await store.create(
		"discard",
		{ kind: "manual" },
		{ blocks: [paragraph("b", "discard")] },
	);
	await store.remove(briefly.id);
	const other = await store.create("other", { kind: "manual" });
	now++;
	current = [paragraph("a", "latest")];
	const latest = await store.create("doc", { kind: "auto", trigger: "idle" });
	const manual = await store.create("doc", { kind: "manual" });
	expect(await store.prune("doc", 2 * 86_400_000)).toEqual([
		middle.id,
		oldest.id,
	]);
	const keys = () =>
		kv.transaction(["nodes", "blocks"], "readonly", async (tx) => [
			await tx.keys("nodes"),
			await tx.keys("blocks"),
		]);
	const before = await keys();
	failSweep = true;
	await expect(store.collectGarbage()).rejects.toThrow("Interrupted sweep");
	expect(await keys()).toEqual(before);
	failSweep = false;
	expect(await store.collectGarbage()).toEqual({ nodes: 2, blocks: 2 });
	expect(await store.list("doc")).toEqual([manual, latest]);
	const { roots, store: manifests } = await store.loadManifests([
		latest.id,
		other.id,
	]);
	const hashes = roots.flatMap((root) =>
		Array.from(manifestEntries(manifests, root), ({ hash }) => hash),
	);
	expect((await store.blocks(hashes)).size).toBe(2);
});

it("can regrow a manifest after an older root is reclaimed", async () => {
	const kv = new MemoryKV();
	const full = Array.from({ length: 800 }, (_, i) =>
		paragraph(`b-${i}`, "text"),
	);
	const store = new StoredVersionStore(kv, {
		capture: () => ({ blocks: full }),
	});
	const oldest = await store.create("doc", { kind: "manual" });
	const { roots, store: nodes } = await store.loadManifests([oldest.id]);
	let ref = roots[0];
	let node = getManifestNode(nodes, ref);
	while ("children" in node) {
		ref = node.children[0];
		node = getManifestNode(nodes, ref);
	}
	const short = await store.create(
		"doc",
		{ kind: "manual" },
		{ blocks: full.slice(0, ref.count) },
	);
	expect(short.root).toBe(ref.hash);
	await store.remove(oldest.id);
	await store.collectGarbage();
	const regrown = await store.create("doc", { kind: "manual" });
	expect(regrown.root).toBe(oldest.root);
	const restored = await store.loadManifests([regrown.id]);
	expect(
		Array.from(
			manifestEntries(restored.store, restored.roots[0]),
			({ id }) => id,
		),
	).toEqual(full.map(({ id }) => id));
});

it("keeps pinned and named automatic versions through pruning and garbage collection", async () => {
	let now = 0;
	let current = [paragraph("a", "v0")];
	const store = new StoredVersionStore(new MemoryKV(), {
		capture: () => ({ blocks: current }),
		now: () => now,
	});
	const saved = [];
	for (let i = 0; i < 4; i++) {
		current = [paragraph("a", `v${i}`), paragraph(`only${i}`, `only in v${i}`)];
		saved.push(await store.create("doc", { kind: "auto", trigger: "idle" }));
		now += 60_000; // all in one hour
	}
	const [plain, pinned, named, newest] = saved;
	expect(await store.update(pinned.id, { pinned: true })).toMatchObject({
		pinned: true,
		kind: "auto",
	});
	expect(
		await store.update(named.id, { name: "  Draft  ", note: " sent " }),
	).toMatchObject({ name: "Draft", note: "sent", kind: "auto" });
	expect(await store.update("missing", { pinned: true })).toBeUndefined();

	// Two days later only the newest plain automatic version of that hour stays.
	expect(await store.prune("doc", 2 * 86_400_000)).toEqual([plain.id]);
	await store.collectGarbage();
	const ids = (await store.list("doc")).map((v) => v.id);
	expect(ids).toEqual([newest.id, named.id, pinned.id]);
	for (const version of [pinned, named]) {
		const { roots, store: nodes } = await store.loadManifests([version.id]);
		const entries = Array.from(manifestEntries(nodes, roots[0]));
		const blocks = await store.blocks(entries.map((e) => e.hash));
		expect(blocks.size).toBe(entries.length);
	}

	// Unpinning and clearing the name hands them back to retention.
	await store.update(pinned.id, { pinned: false });
	const cleared = await store.update(named.id, { name: "", note: "" });
	expect(cleared?.name).toBeUndefined();
	expect(cleared?.note).toBeUndefined();
	expect((await store.prune("doc", 2 * 86_400_000)).sort()).toEqual(
		[pinned.id, named.id].sort(),
	);
});
