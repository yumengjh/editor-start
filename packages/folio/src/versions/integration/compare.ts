import type { Block } from "../../model/types";
import type { CanonicalBlock } from "../canonical";
import { type BlockChange, diffManifests } from "../diff";
import {
	buildManifest,
	type ManifestEntry,
	type ManifestNode,
	type ManifestRef,
	manifestEntries,
	type NodeStore,
	updateManifest,
} from "../manifest";
import { sparseManifestSplices } from "../store/manifestSplices";
import type { StoredVersionStore, VersionInfo } from "../store/versionStore";

/** One side of a comparison: a stored version, or the live document. */
export interface CompareSide {
	/** The stored version; null for the live document. */
	readonly version: VersionInfo | null;
	readonly root: ManifestRef;
	readonly entries: readonly ManifestEntry[];
	/** The live document's blocks, aligned with `entries` (live side only). */
	readonly blocks: readonly Block[] | null;
}

/** A block-level diff from `base` (older) to `target` (newer). */
export interface Comparison {
	readonly base: CompareSide;
	readonly target: CompareSide;
	/** Sorted by position; indexes refer to each side's `entries`. */
	readonly changes: readonly BlockChange[];
}

/** A node store over others, keeping the nodes it creates to itself. */
class LayeredNodes implements NodeStore {
	private readonly added = new Map<string, ManifestNode>();

	constructor(private readonly below: readonly NodeStore[]) {}

	get(hash: string): ManifestNode | undefined {
		const own = this.added.get(hash);
		if (own) return own;
		for (const store of this.below) {
			const node = store.get(hash);
			if (node) return node;
		}
		return undefined;
	}

	put(hash: string, node: ManifestNode): void {
		this.added.set(hash, node);
	}
}

interface VersionTree {
	readonly version: VersionInfo;
	readonly root: ManifestRef;
	readonly store: NodeStore;
	readonly entries: readonly ManifestEntry[];
}

const TREE_CACHE = 6;
const CONTENT_CACHE = 50_000;

/** Block contents loaded from the version store, by hash. */
export class ContentCache {
	private readonly loaded = new Map<string, CanonicalBlock>();

	constructor(private readonly versions: StoredVersionStore) {}

	get(hash: string): CanonicalBlock | undefined {
		return this.loaded.get(hash);
	}

	/** Load the hashes not in the cache yet. */
	async load(hashes: Iterable<string>): Promise<void> {
		const missing = new Set<string>();
		for (const hash of hashes) if (!this.loaded.has(hash)) missing.add(hash);
		if (!missing.size) return;
		const blocks = await this.versions.blocks([...missing]);
		if (this.loaded.size + blocks.size > CONTENT_CACHE) this.loaded.clear();
		for (const [hash, block] of blocks) this.loaded.set(hash, block);
	}
}

/** Swap the direction of a change: a diff from A to B into one from B to A. */
export function invertChange(change: BlockChange): BlockChange {
	switch (change.kind) {
		case "added":
			return { kind: "removed", before: change.after };
		case "removed":
			return { kind: "added", after: change.before };
		case "modified":
			return {
				kind: "modified",
				before: change.after,
				after: change.before,
				moved: change.moved,
			};
		case "moved":
			return { kind: "moved", before: change.after, after: change.before };
	}
}

/** The same comparison read the other way: target becomes base. */
export function invertComparison(comparison: Comparison): Comparison {
	return {
		base: comparison.target,
		target: comparison.base,
		changes: comparison.changes.map(invertChange),
	};
}

function hasPairCandidates(changes: readonly BlockChange[]): boolean {
	let added = false;
	let removed = false;
	for (const change of changes) {
		if (change.kind === "added") added = true;
		else if (change.kind === "removed") removed = true;
		if (added && removed) return true;
	}
	return false;
}

/** The shared machinery of comparisons and restores for one document. */
export class VersionComparer {
	private readonly trees = new Map<string, Promise<VersionTree>>();
	readonly content: ContentCache;

	constructor(
		private readonly versions: StoredVersionStore,
		private readonly getVersion: (id: string) => Promise<VersionInfo>,
	) {
		this.content = new ContentCache(versions);
	}

	/** A stored version's manifest tree, kept for the last few versions used. */
	tree(id: string): Promise<VersionTree> {
		let tree = this.trees.get(id);
		if (tree) {
			// Refresh its position in the LRU order.
			this.trees.delete(id);
			this.trees.set(id, tree);
			return tree;
		}
		tree = (async () => {
			const version = await this.getVersion(id);
			const {
				roots: [root],
				store,
			} = await this.versions.loadManifests([id]);
			return {
				version,
				root,
				store,
				entries: Array.from(manifestEntries(store, root)),
			};
		})();
		tree.catch(() => this.trees.delete(id));
		this.trees.set(id, tree);
		while (this.trees.size > TREE_CACHE) {
			const oldest = this.trees.keys().next().value as string;
			this.trees.delete(oldest);
		}
		return tree;
	}

	/** Forget a version (removed or changed). */
	forget(id: string): void {
		this.trees.delete(id);
	}

	/**
	 * The live document's manifest, built as an update of `base` so the two
	 * trees share every page the edits did not touch.
	 */
	async live(
		blocks: readonly Block[],
		base: VersionTree,
	): Promise<{ side: CompareSide; store: NodeStore }> {
		const entries = await this.versions.entries(blocks);
		const store = new LayeredNodes([base.store]);
		const splices = sparseManifestSplices(base.entries, entries);
		const root = splices
			? await updateManifest(store, base.root, splices)
			: await buildManifest(store, entries);
		return { side: { version: null, root, entries, blocks }, store };
	}

	/** Content by hash for text-based pairing, from the cache or the live side. */
	private async pairing(
		changes: readonly BlockChange[],
		sides: readonly CompareSide[],
	): Promise<(hash: string) => CanonicalBlock | undefined> {
		const live = new Map<string, Block>();
		const stored: string[] = [];
		for (const change of changes) {
			if (change.kind !== "added" && change.kind !== "removed") continue;
			const location = change.kind === "added" ? change.after : change.before;
			const side = change.kind === "added" ? sides[1] : sides[0];
			const block = side.blocks?.[location.index];
			if (block) live.set(location.hash, block);
			else stored.push(location.hash);
		}
		await this.content.load(stored);
		return (hash) => live.get(hash) ?? this.content.get(hash);
	}

	private async diff(
		store: NodeStore,
		base: CompareSide,
		target: CompareSide,
	): Promise<BlockChange[]> {
		const changes = diffManifests(store, base.root, target.root);
		// Nearby blocks whose IDs both changed (a re-import, a paste) may still
		// be the same block edited: pair them by text in a second pass.
		if (!hasPairCandidates(changes)) return changes;
		const loadBlock = await this.pairing(changes, [base, target]);
		return diffManifests(store, base.root, target.root, { loadBlock });
	}

	/** Compare a stored version with the live document. */
	async compareWithLive(
		baseId: string,
		blocks: readonly Block[],
	): Promise<Comparison> {
		const tree = await this.tree(baseId);
		const base: CompareSide = { ...tree, blocks: null };
		const { side: target, store } = await this.live(blocks, tree);
		return { base, target, changes: await this.diff(store, base, target) };
	}

	/** Everything in a stored version, as added to an empty document. */
	async compareWithEmpty(targetId: string): Promise<Comparison> {
		const tree = await this.tree(targetId);
		const store = new LayeredNodes([tree.store]);
		const root = await buildManifest(store, []);
		const base: CompareSide = {
			version: null,
			root,
			entries: [],
			blocks: null,
		};
		const target: CompareSide = { ...tree, blocks: null };
		const changes: BlockChange[] = tree.entries.map((entry, index) => ({
			kind: "added",
			after: { ...entry, index },
		}));
		return { base, target, changes };
	}

	/** A stored version's blocks, in order (loaded outside the content cache). */
	async blocksOf(id: string): Promise<Block[]> {
		const { entries } = await this.tree(id);
		const contents = await this.versions.blocks([
			...new Set(entries.map((entry) => entry.hash)),
		]);
		return entries.map(({ id: blockId, hash }) => {
			const content = contents.get(hash);
			if (!content) throw new Error(`Folio: missing block ${hash}`);
			return { ...content, id: blockId };
		});
	}

	/** Hash a live snapshot ahead of a comparison (cached per block object). */
	async warm(blocks: readonly Block[]): Promise<void> {
		await this.versions.entries(blocks);
	}

	/** Compare two stored versions. */
	async compareVersions(baseId: string, targetId: string): Promise<Comparison> {
		const [before, after] = await Promise.all([
			this.tree(baseId),
			this.tree(targetId),
		]);
		const base: CompareSide = { ...before, blocks: null };
		const target: CompareSide = { ...after, blocks: null };
		const store = new LayeredNodes([before.store, after.store]);
		return { base, target, changes: await this.diff(store, base, target) };
	}

	/**
	 * Everything a restore of version `id` onto `blocks` needs: the changes
	 * from the live document to the version, and the version's blocks.
	 * Unchanged blocks are the live objects; the others are loaded.
	 */
	async restoreTarget(
		id: string,
		blocks: readonly Block[],
		indexOf: (id: string) => number,
	): Promise<{ target: Block[]; changes: BlockChange[] }> {
		const tree = await this.tree(id);
		const version: CompareSide = { ...tree, blocks: null };
		const { side: live, store } = await this.live(blocks, tree);
		const changes = await this.diff(store, live, version);
		const target = await this.materialize(tree.entries, live, indexOf, true);
		return { target, changes };
	}

	/**
	 * A version's blocks in order. Blocks equal to a live block (same id and
	 * hash) are the live objects. With `load`, the others are loaded; without
	 * it, blocks not in the cache are id-only placeholders.
	 */
	async materialize(
		entries: readonly ManifestEntry[],
		live: CompareSide,
		indexOf: (id: string) => number,
		load: boolean,
	): Promise<Block[]> {
		const blocks = new Array<Block>(entries.length);
		const missing: number[] = [];
		for (let i = 0; i < entries.length; i++) {
			const { id, hash } = entries[i];
			const at = indexOf(id);
			const block = at >= 0 ? live.blocks?.[at] : undefined;
			if (block && live.entries[at]?.hash === hash) blocks[i] = block;
			else missing.push(i);
		}
		if (load) await this.content.load(missing.map((i) => entries[i].hash));
		for (const i of missing) {
			const { id, hash } = entries[i];
			const content = this.content.get(hash);
			// Placeholders only stand for blocks a partial restore leaves alone.
			blocks[i] = content ? { ...content, id } : { id, type: "", props: {} };
		}
		return blocks;
	}
}
