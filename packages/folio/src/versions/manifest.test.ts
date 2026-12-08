import { describe, expect, it } from "vitest";
import { diffManifests } from "./diff";
import {
	buildManifest,
	getManifestNode,
	type ManifestEntry,
	type ManifestRef,
	type ManifestSplice,
	MemoryNodeStore,
	manifestEntries,
	type NodeStore,
	updateManifest,
} from "./manifest";

function entries(count: number, prefix = "block"): ManifestEntry[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `${prefix}-${index}`,
		hash: `content-${prefix}-${index}`,
	}));
}

function leafPages(store: NodeStore, root: ManifestRef): ManifestRef[] {
	const node = getManifestNode(store, root);
	return "entries" in node
		? [root]
		: node.children.flatMap((child) => leafPages(store, child));
}

describe("version manifests", () => {
	it("matches a full rebuild through splices, tree shrink and regrowth", async () => {
		const store = new MemoryNodeStore();
		let blocks = entries(16_000);
		let root = await buildManifest(store, blocks);
		let seed = 0x93e310f1;
		for (let round = 0; round < 24; round++) {
			seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
			const index = seed % (blocks.length + 1);
			const end = index + Math.min(blocks.length - index, round * round);
			const insert = entries((seed >>> 16) % 400, `insert-${round}`);
			const tail = entries(round % 3, `tail-${round}`);
			const edits: ManifestSplice[] = [
				{ index, deleteCount: end - index, insert },
				{ index: blocks.length, deleteCount: 0, insert: tail },
			];
			root = await updateManifest(store, root, edits);
			blocks = [
				...blocks.slice(0, index),
				...insert,
				...blocks.slice(end),
				...tail,
			];
			expect(root).toEqual(await buildManifest(store, blocks));
		}
		const empty = await updateManifest(store, root, [
			{ index: 0, deleteCount: root.count },
		]);
		expect(empty).toEqual(await buildManifest(store, []));
		expect(
			await updateManifest(store, empty, [
				{ index: 0, deleteCount: 0, insert: blocks },
			]),
		).toEqual(root);
		expect(Array.from(manifestEntries(store, root))).toEqual(blocks);
	});

	it("keeps old roots readable and avoids loading untouched leaf entries", async () => {
		const backing = new MemoryNodeStore();
		const blocks = entries(12_000);
		const before = await buildManifest(backing, blocks);
		let leafReads = 0;
		const store: NodeStore = {
			get(hash) {
				const node = backing.get(hash);
				if (node && "entries" in node) leafReads++;
				return node;
			},
			put(hash, node) {
				backing.put(hash, node);
			},
		};
		const index = 4321;
		const updated = { ...blocks[index], hash: "new-content" };
		const after = await updateManifest(store, before, [
			{ index, deleteCount: 1, insert: [updated] },
		]);
		expect(leafReads).toBeLessThan(5);
		leafReads = 0;
		expect(diffManifests(store, before, after)).toEqual([
			{
				kind: "modified",
				moved: false,
				before: { ...blocks[index], index },
				after: { ...updated, index },
			},
		]);
		expect(leafReads).toBe(2);
		expect(Array.from(manifestEntries(backing, before))).toEqual(blocks);
	});

	it("recognizes a byte-identical page moved across unchanged blocks", async () => {
		const store = new MemoryNodeStore();
		const blocks = entries(12_000);
		const before = await buildManifest(store, blocks);
		const leaves = leafPages(store, before);
		const start = leaves[0].count;
		const moved = blocks.slice(start, start + leaves[1].count);
		const destination = leaves
			.slice(0, 30)
			.reduce((count, leaf) => count + leaf.count, 0);
		const after = await updateManifest(store, before, [
			{ index: start, deleteCount: moved.length },
			{ index: destination, deleteCount: 0, insert: moved },
		]);
		expect(new Set(leafPages(store, after).map((leaf) => leaf.hash))).toContain(
			leaves[1].hash,
		);
		expect(diffManifests(store, before, after)).toEqual(
			moved.map((entry, offset) => ({
				kind: "moved",
				before: { ...entry, index: start + offset },
				after: { ...entry, index: destination - moved.length + offset },
			})),
		);
	});

	it("reports a move and edit together without counting shifted neighbors", async () => {
		const store = new MemoryNodeStore();
		const [first, moved, third, fourth] = entries(4);
		const before = await buildManifest(store, [first, moved, third, fourth]);
		const edited = { ...moved, hash: "edited" };
		const after = await buildManifest(store, [first, third, fourth, edited]);
		expect(diffManifests(store, before, after)).toEqual([
			{
				kind: "modified",
				moved: true,
				before: { ...moved, index: 1 },
				after: { ...edited, index: 3 },
			},
		]);
	});

	it("pairs nearby regenerated IDs by hash before text similarity", async () => {
		const store = new MemoryNodeStore();
		const before = await buildManifest(store, [
			{ id: "old-exact", hash: "same" },
			{ id: "old-text", hash: "before" },
			{ id: "deleted", hash: "other" },
		]);
		const after = await buildManifest(store, [
			{ id: "new-text", hash: "after" },
			{ id: "new-exact", hash: "same" },
			{ id: "inserted", hash: "unrelated" },
		]);
		const changes = diffManifests(store, before, after, {
			loadBlock(hash) {
				if (hash === "before" || hash === "after") {
					return {
						type: "paragraph",
						props: {},
						content: [
							{ text: `一份版本比较文档 ${hash === "before" ? "甲" : "乙"}` },
						],
					};
				}
			},
		});
		expect(changes).toEqual([
			{
				kind: "modified",
				moved: false,
				before: { id: "old-text", hash: "before", index: 1 },
				after: { id: "new-text", hash: "after", index: 0 },
			},
			{
				kind: "moved",
				before: { id: "old-exact", hash: "same", index: 0 },
				after: { id: "new-exact", hash: "same", index: 1 },
			},
			{ kind: "removed", before: { id: "deleted", hash: "other", index: 2 } },
			{ kind: "added", after: { id: "inserted", hash: "unrelated", index: 2 } },
		]);
	});
});
