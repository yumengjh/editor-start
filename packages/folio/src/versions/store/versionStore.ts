import { lengthOf } from "../../model/inline";
import type { Block } from "../../model/types";
import type { AutoVersionTrigger } from "../autoPolicy";
import {
	type CanonicalBlock,
	canonicalizeBlock,
	canonicalJson,
	hash128,
	tableRows,
} from "../canonical";
import {
	buildManifest,
	getManifestNode,
	type ManifestEntry,
	type ManifestNode,
	type ManifestRef,
	manifestEntries,
	type NodeStore,
	updateManifest,
} from "../manifest";
import { retainedVersionIds } from "../retention";
import { type KVStore, type KVTransaction, VERSION_STORES } from "./kv";
import { sparseManifestSplices } from "./manifestSplices";

export interface VersionCreateInfo {
	kind: "manual" | "auto";
	name?: string;
	note?: string;
	createdBy?: string;
	trigger?: AutoVersionTrigger;
}

export interface VersionInfo extends VersionCreateInfo {
	id: string;
	/** Kept by retention pruning however old (as named and manual versions are). */
	pinned?: boolean;
	docId: string;
	createdAt: number;
	contributors: string[];
	root: string;
	frontier: Uint8Array;
	stats: { blocks: number; chars: number };
}

/** A consistent capture. The block array and its block objects are immutable. */
export interface VersionSnapshot {
	blocks: readonly Block[];
	frontier?: Uint8Array;
	contributors?: readonly string[];
}

export interface VersionStore {
	list(
		docId: string,
		options?: { before?: string; limit?: number },
	): Promise<VersionInfo[]>;
	/** An automatic save with the same root returns the previous record. */
	create(
		docId: string,
		info: VersionCreateInfo,
		snapshot?: VersionSnapshot,
	): Promise<VersionInfo>;
	manifest(versionId: string): Promise<ManifestNode>;
	blocks(hashes: readonly string[]): Promise<Map<string, CanonicalBlock>>;
	remove(versionId: string): Promise<void>;
}

/**
 * Where a version controller keeps versions: the browser's version database
 * (`StoredVersionStore`) or a server (`@yumg/yueditor/sync`).
 */
export interface VersionBackend {
	list(
		docId: string,
		options?: { before?: string; limit?: number },
	): Promise<VersionInfo[]>;
	get(versionId: string): Promise<VersionInfo | undefined>;
	create(
		docId: string,
		info: VersionCreateInfo,
		snapshot: VersionSnapshot,
	): Promise<VersionInfo>;
	update(
		versionId: string,
		patch: VersionPatch,
	): Promise<VersionInfo | undefined>;
	remove(versionId: string): Promise<void>;
	/** Remove automatic versions outside the retention tiers; returns their ids. */
	prune(docId: string): Promise<string[]>;
	collectGarbage(): Promise<unknown>;
	loadManifests(
		versionIds: readonly string[],
	): Promise<{ roots: ManifestRef[]; store: NodeStore }>;
	blocks(hashes: readonly string[]): Promise<Map<string, CanonicalBlock>>;
	/** Manifest entries (id and content hash) of live blocks. */
	entries(blocks: readonly Block[]): Promise<ManifestEntry[]>;
}

/** Metadata a version can change after it is saved; empty text clears a field. */
export interface VersionPatch {
	name?: string;
	note?: string;
	pinned?: boolean;
}

export interface VersionStoreOptions {
	capture(docId: string): VersionSnapshot;
	now?: () => number;
}

interface CatalogEntry {
	id: string;
	createdAt: number;
	ordinal: number;
	root: ManifestRef;
}

interface Catalog {
	revision: number;
	entries: readonly CatalogEntry[];
}

interface CachedManifest {
	root: ManifestRef;
	nodes: ReadonlyMap<string, ManifestNode>;
	entries: readonly ManifestEntry[];
}

interface CachedBlock {
	entry: ManifestEntry;
	content: CanonicalBlock;
	chars: number;
}

class LayeredNodes implements NodeStore {
	readonly added = new Map<string, ManifestNode>();

	constructor(private readonly stored?: ReadonlyMap<string, ManifestNode>) {}

	get(hash: string): ManifestNode | undefined {
		return this.added.get(hash) ?? this.stored?.get(hash);
	}

	put(hash: string, node: ManifestNode): void {
		this.added.set(hash, node);
	}
}

const EMPTY_CATALOG: Catalog = { revision: 0, entries: [] };
const HASH_CONCURRENCY = 8;

async function requireRecord<T>(
	tx: KVTransaction,
	store: string,
	key: string,
): Promise<T> {
	const value = await tx.get<T>(store, key);
	if (value === undefined)
		throw new Error(`Missing version store record in ${store}: ${key}`);
	return value;
}

async function readManifestNodes(
	tx: KVTransaction,
	roots: Iterable<string>,
): Promise<Map<string, ManifestNode>> {
	const nodes = new Map<string, ManifestNode>();
	let level = new Set(roots);
	while (level.size) {
		const hashes = Array.from(level);
		const page = await Promise.all(
			hashes.map((hash) => requireRecord<ManifestNode>(tx, "nodes", hash)),
		);
		level = new Set();
		for (let index = 0; index < hashes.length; index++)
			nodes.set(hashes[index], page[index]);
		for (const node of page) {
			if ("children" in node) {
				for (const child of node.children)
					if (!nodes.has(child.hash)) level.add(child.hash);
			}
		}
	}
	return nodes;
}

function reachableNodes(
	store: NodeStore,
	root: ManifestRef,
): Map<string, ManifestNode> {
	const nodes = new Map<string, ManifestNode>();
	const visit = (ref: ManifestRef) => {
		if (nodes.has(ref.hash)) return;
		const node = getManifestNode(store, ref);
		nodes.set(ref.hash, node);
		if ("children" in node) for (const child of node.children) visit(child);
	};
	visit(root);
	return nodes;
}

function blockCharacters(block: CanonicalBlock): number {
	if (block.type === "code" && typeof block.props.code === "string")
		return block.props.code.length;
	if (block.type === "image" && typeof block.props.alt === "string")
		return block.props.alt.length;
	if (block.type === "attachment" && typeof block.props.name === "string")
		return block.props.name.length;
	let chars = lengthOf(block.content);
	const rows = tableRows(block);
	if (rows)
		for (const row of rows) for (const cell of row) chars += lengthOf(cell);
	return chars;
}

/** IDs retain their pagination position even if a version is removed. */
function afterCursor(
	entries: readonly CatalogEntry[],
	docId: string,
	cursor: string,
): number {
	let fields: unknown;
	try {
		fields = JSON.parse(cursor);
	} catch {
		return entries.length;
	}
	if (
		!Array.isArray(fields) ||
		fields.length !== 3 ||
		fields[0] !== docId ||
		typeof fields[1] !== "number" ||
		typeof fields[2] !== "number"
	)
		return entries.length;
	const [, time, ordinal] = fields;
	const index = entries.findIndex(
		(entry) =>
			entry.createdAt < time ||
			(entry.createdAt === time && entry.ordinal < ordinal),
	);
	return index < 0 ? entries.length : index;
}

export class StoredVersionStore implements VersionStore, VersionBackend {
	private readonly hashed = new WeakMap<Block, CachedBlock>();
	private readonly pending = new WeakMap<Block, Promise<CachedBlock>>();
	private readonly now: () => number;
	/** Keep one hot tree. Every retained version can also be loaded from KV. */
	private recent?: CachedManifest;

	constructor(
		private readonly kv: KVStore,
		private readonly options: VersionStoreOptions,
	) {
		this.now = options.now ?? Date.now;
	}

	private async hashOne(block: Block): Promise<CachedBlock> {
		const cached = this.hashed.get(block);
		if (cached) return cached;
		const ongoing = this.pending.get(block);
		if (ongoing) return ongoing;
		const json = canonicalJson(canonicalizeBlock(block));
		const task = hash128(json).then((hash) => {
			const content = JSON.parse(json) as CanonicalBlock;
			const result = {
				entry: { id: block.id, hash },
				content,
				chars: blockCharacters(content),
			};
			this.hashed.set(block, result);
			return result;
		});
		this.pending.set(block, task);
		try {
			return await task;
		} finally {
			this.pending.delete(block);
		}
	}

	private async hashSnapshot(blocks: readonly Block[]): Promise<CachedBlock[]> {
		const result = new Array<CachedBlock>(blocks.length);
		const missing: number[] = [];
		for (let index = 0; index < blocks.length; index++) {
			const cached = this.hashed.get(blocks[index]);
			if (cached) result[index] = cached;
			else missing.push(index);
		}
		let next = 0;
		const hashNext = async () => {
			while (next < missing.length) {
				const index = missing[next++];
				result[index] = await this.hashOne(blocks[index]);
			}
		};
		await Promise.all(
			Array.from(
				{ length: Math.min(missing.length, HASH_CONCURRENCY) },
				hashNext,
			),
		);
		return result;
	}

	/**
	 * Manifest entries of a snapshot, hashed with the same per-object cache as
	 * `create`. Nothing is stored: use it to compare a live document.
	 */
	async entries(blocks: readonly Block[]): Promise<ManifestEntry[]> {
		return (await this.hashSnapshot(blocks)).map((item) => item.entry);
	}

	private async previous(
		docId: string,
	): Promise<{ catalog: Catalog; base?: CachedManifest }> {
		return this.kv.transaction(["catalog", "nodes"], "readonly", async (tx) => {
			const catalog =
				(await tx.get<Catalog>("catalog", docId)) ?? EMPTY_CATALOG;
			const latest = catalog.entries[0];
			if (!latest) return { catalog };
			if (this.recent?.root.hash === latest.root.hash)
				return { catalog, base: this.recent };
			const nodes = await readManifestNodes(tx, [latest.root.hash]);
			const entries = Array.from(
				manifestEntries(new LayeredNodes(nodes), latest.root),
			);
			return { catalog, base: { root: latest.root, nodes, entries } };
		});
	}

	async list(
		docId: string,
		options: { before?: string; limit?: number } = {},
	): Promise<VersionInfo[]> {
		if (
			options.limit !== undefined &&
			(!Number.isSafeInteger(options.limit) || options.limit < 0)
		) {
			throw new RangeError("Invalid version page size");
		}
		return this.kv.transaction(
			["catalog", "versions"],
			"readonly",
			async (tx) => {
				const catalog =
					(await tx.get<Catalog>("catalog", docId)) ?? EMPTY_CATALOG;
				const start =
					options.before === undefined
						? 0
						: afterCursor(catalog.entries, docId, options.before);
				const page = catalog.entries.slice(
					start,
					options.limit === undefined ? undefined : start + options.limit,
				);
				return Promise.all(
					page.map(({ id }) => requireRecord<VersionInfo>(tx, "versions", id)),
				);
			},
		);
	}

	async create(
		docId: string,
		info: VersionCreateInfo,
		snapshot = this.options.capture(docId),
	): Promise<VersionInfo> {
		const createdAt = this.now();
		if (!Number.isFinite(createdAt))
			throw new RangeError("Invalid version timestamp");
		const request = { ...info };
		const frontier = snapshot.frontier?.slice() ?? new Uint8Array(0);
		const contributors = Array.from(new Set(snapshot.contributors));
		const hashed = await this.hashSnapshot(snapshot.blocks);
		const entries = hashed.map((item) => item.entry);
		let chars = 0;
		for (const item of hashed) chars += item.chars;

		while (true) {
			const { catalog, base } = await this.previous(docId);
			const staged = new LayeredNodes(base?.nodes);
			const splices = base && sparseManifestSplices(base.entries, entries);
			const root =
				base && splices
					? await updateManifest(staged, base.root, splices)
					: await buildManifest(staged, entries);
			const nodes =
				base?.root.hash === root.hash
					? base.nodes
					: reachableNodes(staged, root);
			const version = await this.kv.transaction(
				VERSION_STORES,
				"readwrite",
				async (tx) => {
					const current =
						(await tx.get<Catalog>("catalog", docId)) ?? EMPTY_CATALOG;
					if (current.revision !== catalog.revision) return undefined;
					const latest = current.entries[0];
					if (request.kind === "auto" && latest?.root.hash === root.hash) {
						return requireRecord<VersionInfo>(tx, "versions", latest.id);
					}

					const contents = new Map<string, CanonicalBlock>();
					if (splices) {
						for (const splice of splices) {
							for (let i = 0; i < (splice.insert?.length ?? 0); i++) {
								const { entry, content } = hashed[splice.newIndex + i];
								contents.set(entry.hash, content);
							}
						}
					} else
						for (const { entry, content } of hashed)
							contents.set(entry.hash, content);
					for (const [hash, content] of contents) {
						if ((await tx.get("blocks", hash)) === undefined)
							await tx.put("blocks", hash, content);
					}
					for (const [hash, node] of staged.added) {
						if (nodes.has(hash) && (await tx.get("nodes", hash)) === undefined)
							await tx.put("nodes", hash, node);
					}

					const ordinal = current.revision + 1;
					const id = JSON.stringify([docId, createdAt, ordinal]);
					const record: VersionInfo = {
						...request,
						id,
						docId,
						createdAt,
						root: root.hash,
						frontier,
						contributors,
						stats: { blocks: root.count, chars },
					};
					const history = current.entries.slice();
					const index = history.findIndex(
						(entry) => entry.createdAt <= createdAt,
					);
					history.splice(index < 0 ? history.length : index, 0, {
						id,
						createdAt,
						ordinal,
						root,
					});
					await tx.put("versions", id, record);
					await tx.put("catalog", docId, {
						revision: ordinal,
						entries: history,
					});
					return record;
				},
			);
			if (version) {
				this.recent = { root, nodes, entries };
				return version;
			}
			// A concurrent writer changed the catalog. Rebuild against its retained head.
		}
	}

	/**
	 * Put in a version that was saved elsewhere, as it is: its id, its time and
	 * what is said about it. One that is here already stays.
	 */
	async add(info: VersionInfo, blocks: readonly Block[]): Promise<void> {
		const hashed = await this.hashSnapshot(blocks);
		const staged = new LayeredNodes();
		const root = await buildManifest(
			staged,
			hashed.map((item) => item.entry),
		);
		const nodes = reachableNodes(staged, root);
		const { id, docId, createdAt } = info;
		await this.kv.transaction(VERSION_STORES, "readwrite", async (tx) => {
			if (await tx.get("versions", id)) return;
			for (const { entry, content } of hashed)
				if ((await tx.get("blocks", entry.hash)) === undefined)
					await tx.put("blocks", entry.hash, content);
			for (const [hash, node] of nodes)
				if ((await tx.get("nodes", hash)) === undefined)
					await tx.put("nodes", hash, node);
			const catalog =
				(await tx.get<Catalog>("catalog", docId)) ?? EMPTY_CATALOG;
			const ordinal = catalog.revision + 1;
			const entries = catalog.entries.slice();
			const index = entries.findIndex((entry) => entry.createdAt <= createdAt);
			entries.splice(index < 0 ? entries.length : index, 0, {
				id,
				createdAt,
				ordinal,
				root,
			});
			await tx.put("versions", id, { ...info, root: root.hash });
			await tx.put("catalog", docId, { revision: ordinal, entries });
		});
	}

	async get(versionId: string): Promise<VersionInfo | undefined> {
		return this.kv.transaction(["versions"], "readonly", (tx) =>
			tx.get<VersionInfo>("versions", versionId),
		);
	}

	async manifest(versionId: string): Promise<ManifestNode> {
		return this.kv.transaction(
			["versions", "nodes"],
			"readonly",
			async (tx) => {
				const version = await requireRecord<VersionInfo>(
					tx,
					"versions",
					versionId,
				);
				return requireRecord<ManifestNode>(tx, "nodes", version.root);
			},
		);
	}

	/** Load roots into one synchronous node store for the manifest diff engine. */
	async loadManifests(
		versionIds: readonly string[],
	): Promise<{ roots: ManifestRef[]; store: NodeStore }> {
		return this.kv.transaction(
			["versions", "nodes"],
			"readonly",
			async (tx) => {
				const versions = await Promise.all(
					versionIds.map((id) =>
						requireRecord<VersionInfo>(tx, "versions", id),
					),
				);
				const roots = versions.map((version) => ({
					hash: version.root,
					count: version.stats.blocks,
				}));
				const nodes = await readManifestNodes(
					tx,
					roots.map((root) => root.hash),
				);
				return { roots, store: new LayeredNodes(nodes) };
			},
		);
	}

	async blocks(
		hashes: readonly string[],
	): Promise<Map<string, CanonicalBlock>> {
		return this.kv.transaction(["blocks"], "readonly", async (tx) => {
			const unique = Array.from(new Set(hashes));
			const values = await Promise.all(
				unique.map((hash) => tx.get<CanonicalBlock>("blocks", hash)),
			);
			const blocks = new Map<string, CanonicalBlock>();
			for (let i = 0; i < unique.length; i++) {
				const value = values[i];
				if (value) blocks.set(unique[i], value);
			}
			return blocks;
		});
	}

	/**
	 * Change a version's name, note or pin. Its content and kind stay; a named
	 * or pinned version is kept by retention pruning. Resolves undefined when
	 * the version does not exist.
	 */
	async update(
		versionId: string,
		patch: VersionPatch,
	): Promise<VersionInfo | undefined> {
		return this.kv.transaction(["versions"], "readwrite", async (tx) => {
			const record = await tx.get<VersionInfo>("versions", versionId);
			if (!record) return undefined;
			const next: VersionInfo = { ...record };
			for (const key of ["name", "note"] as const) {
				if (patch[key] === undefined) continue;
				const text = patch[key].trim();
				if (text) next[key] = text;
				else delete next[key];
			}
			if (patch.pinned !== undefined) {
				if (patch.pinned) next.pinned = true;
				else delete next.pinned;
			}
			await tx.put("versions", versionId, next);
			return next;
		});
	}

	async remove(versionId: string): Promise<void> {
		await this.kv.transaction(
			["versions", "catalog"],
			"readwrite",
			async (tx) => {
				const version = await tx.get<VersionInfo>("versions", versionId);
				if (!version) return;
				const catalog = await requireRecord<Catalog>(
					tx,
					"catalog",
					version.docId,
				);
				await tx.delete("versions", versionId);
				await tx.put("catalog", version.docId, {
					revision: catalog.revision + 1,
					entries: catalog.entries.filter(({ id }) => id !== versionId),
				});
			},
		);
	}

	/** Remove automatic versions outside the document's retention tiers. */
	async prune(docId: string, now = this.now()): Promise<string[]> {
		return this.kv.transaction(
			["versions", "catalog"],
			"readwrite",
			async (tx) => {
				const catalog =
					(await tx.get<Catalog>("catalog", docId)) ?? EMPTY_CATALOG;
				const versions = await Promise.all(
					catalog.entries.map(({ id }) =>
						requireRecord<VersionInfo>(tx, "versions", id),
					),
				);
				const retained = retainedVersionIds(versions, now);
				const removed: string[] = [];
				for (const { id } of versions) {
					if (retained.has(id)) continue;
					await tx.delete("versions", id);
					removed.push(id);
				}
				if (removed.length)
					await tx.put("catalog", docId, {
						revision: catalog.revision + 1,
						entries: catalog.entries.filter(({ id }) => retained.has(id)),
					});
				return removed;
			},
		);
	}

	/** Mark all retained versions and sweep within one transaction across documents. */
	async collectGarbage(): Promise<{ nodes: number; blocks: number }> {
		return this.kv.transaction(
			["versions", "nodes", "blocks"],
			"readwrite",
			async (tx) => {
				const versionIds = await tx.keys("versions");
				const versions = await Promise.all(
					versionIds.map((id) =>
						requireRecord<VersionInfo>(tx, "versions", id),
					),
				);
				const reachable = await readManifestNodes(
					tx,
					versions.map(({ root }) => root),
				);
				const liveBlocks = new Set<string>();
				for (const node of reachable.values()) {
					if ("entries" in node)
						for (const entry of node.entries) liveBlocks.add(entry.hash);
				}
				const removed = { nodes: 0, blocks: 0 };
				for (const store of ["nodes", "blocks"] as const) {
					const kept = store === "nodes" ? reachable : liveBlocks;
					for (const hash of await tx.keys(store)) {
						if (kept.has(hash)) continue;
						await tx.delete(store, hash);
						removed[store]++;
					}
				}
				return removed;
			},
		);
	}
}
