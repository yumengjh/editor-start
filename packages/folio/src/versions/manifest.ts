import { hash128 } from "./canonical";

export interface ManifestEntry {
	readonly id: string;
	readonly hash: string;
}

export interface ManifestRef {
	readonly hash: string;
	readonly count: number;
}

export type ManifestNode =
	| { readonly level: 0; readonly entries: readonly ManifestEntry[] }
	| { readonly level: number; readonly children: readonly ManifestRef[] };

/** Content-addressed nodes. Readers may share nodes across versions. */
export interface NodeStore {
	get(hash: string): ManifestNode | undefined;
	put(hash: string, node: ManifestNode): void;
}

export class MemoryNodeStore implements NodeStore {
	private readonly nodes = new Map<string, ManifestNode>();

	get size(): number {
		return this.nodes.size;
	}

	get(hash: string): ManifestNode | undefined {
		return this.nodes.get(hash);
	}

	put(hash: string, node: ManifestNode): void {
		this.nodes.set(hash, node);
	}
}

/** A replacement range measured in the original manifest's block positions. */
export interface ManifestSplice {
	readonly index: number;
	readonly deleteCount: number;
	readonly insert?: readonly ManifestEntry[];
}

type PageItem = ManifestEntry | ManifestRef;

interface Patch {
	from: number;
	to: number;
	items: readonly PageItem[];
}

const MAX_PAGE = 256;
const NODE_KEYS = ["level", "entries", "children", "id", "hash", "count"];

/** FNV-1a followed by an avalanche so low bits also distribute sequential IDs. */
function hash32(value: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
	}
	hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
	return hash ^ (hash >>> 13);
}

function cutsPage(item: PageItem, length: number): boolean {
	if (length === MAX_PAGE) return true;
	if ("id" in item) return (hash32(item.id) & 63) === 0;
	// Branch pages must reduce the number of nodes even for adversarial keys.
	return length > 1 && (hash32(item.hash) & 63) === 0;
}

export function getManifestNode(
	store: NodeStore,
	ref: ManifestRef,
): ManifestNode {
	const node = store.get(ref.hash);
	if (!node) throw new Error(`Missing manifest node ${ref.hash}`);
	return node;
}

async function savePage(
	store: NodeStore,
	level: number,
	items: readonly PageItem[],
): Promise<ManifestRef> {
	const node: ManifestNode =
		level === 0
			? { level: 0, entries: items as readonly ManifestEntry[] }
			: { level, children: items as readonly ManifestRef[] };
	let count = items.length;
	if ("children" in node) {
		count = 0;
		for (const child of node.children) count += child.count;
	}
	const hash = await hash128(JSON.stringify(node, NODE_KEYS));
	if (!store.get(hash)) store.put(hash, node);
	return { hash, count };
}

function splitPages(
	store: NodeStore,
	level: number,
	items: readonly PageItem[],
): Promise<ManifestRef[]> {
	const pages: Promise<ManifestRef>[] = [];
	let start = 0;
	for (let i = 0; i < items.length; i++) {
		if (!cutsPage(items[i], i - start + 1)) continue;
		pages.push(savePage(store, level, items.slice(start, i + 1)));
		start = i + 1;
	}
	if (start < items.length)
		pages.push(savePage(store, level, items.slice(start)));
	return Promise.all(pages);
}

async function finishRoot(
	store: NodeStore,
	level: number,
	pages: ManifestRef[],
): Promise<ManifestRef> {
	if (!pages.length) return savePage(store, 0, []);
	while (pages.length > 1) pages = await splitPages(store, ++level, pages);
	let root = pages[0];
	// Shrinking a tree can leave a chain of single-child former roots.
	for (
		let node = getManifestNode(store, root);
		"children" in node && node.children.length === 1;
		node = getManifestNode(store, root)
	) {
		root = node.children[0];
	}
	return root;
}

/** Build a manifest from document order. Entry IDs must be unique. */
export async function buildManifest(
	store: NodeStore,
	entries: readonly ManifestEntry[],
): Promise<ManifestRef> {
	return finishRoot(store, 0, await splitPages(store, 0, entries));
}

/** Stream entries in document order without materializing the entire manifest. */
export function* manifestEntries(
	store: NodeStore,
	root: ManifestRef,
): IterableIterator<ManifestEntry> {
	const node = getManifestNode(store, root);
	if ("entries" in node) yield* node.entries;
	else for (const child of node.children) yield* manifestEntries(store, child);
}

interface LocatedPage {
	node: ManifestNode;
	start: number;
	end: number;
}

function pageAt(
	store: NodeStore,
	root: ManifestRef,
	level: number,
	index: number,
): LocatedPage {
	let ref = root;
	let start = 0;
	let node = getManifestNode(store, ref);
	while (node.level > level && "children" in node) {
		for (const child of node.children) {
			if (index < start + child.count) {
				ref = child;
				break;
			}
			start += child.count;
		}
		node = getManifestNode(store, ref);
	}
	return { node, start, end: start + ref.count };
}

function appendRange(
	page: LocatedPage,
	from: number,
	to: number,
	append: (item: PageItem) => void,
): void {
	if ("entries" in page.node) {
		for (let index = from; index < to; index++)
			append(page.node.entries[index - page.start]);
		return;
	}
	let position = page.start;
	for (const child of page.node.children) {
		if (position >= to) break;
		if (position >= from) append(child);
		position += child.count;
	}
}

async function patchLevel(
	store: NodeStore,
	root: ManifestRef,
	level: number,
	patches: readonly Patch[],
): Promise<Patch[]> {
	const replacements: Promise<Patch>[] = [];
	let patchIndex = 0;
	while (patchIndex < patches.length) {
		let page = pageAt(
			store,
			root,
			level,
			Math.min(patches[patchIndex].from, root.count - 1),
		);
		const start = page.start;
		let position = start;
		let pending: PageItem[] = [];
		const pages: Promise<ManifestRef>[] = [];
		const flush = () => {
			pages.push(savePage(store, level, pending));
			pending = [];
		};
		const append = (item: PageItem) => {
			pending.push(item);
			if (cutsPage(item, pending.length)) flush();
		};

		while (true) {
			const patch = patches[patchIndex];
			if (patch && position === patch.from) {
				for (const item of patch.items) append(item);
				position = patch.to;
				patchIndex++;
				continue;
			}
			if (position === root.count) break;
			if (position >= page.end) {
				page = pageAt(store, root, level, position);
				// The old and new page boundaries align again. Reuse the suffix.
				if (position === page.start && pending.length === 0) break;
			}
			const end = Math.min(page.end, patch?.from ?? root.count);
			appendRange(page, position, end, append);
			position = end;
		}
		if (pending.length) flush();
		const end = position;
		replacements.push(
			Promise.all(pages).then((items) => ({ from: start, to: end, items })),
		);
	}
	return Promise.all(replacements);
}

/**
 * Apply sorted, non-overlapping splices in original coordinates. Only read and
 * rechunk pages between an edit and the next aligned boundary at each level.
 */
export async function updateManifest(
	store: NodeStore,
	root: ManifestRef,
	splices: readonly ManifestSplice[],
): Promise<ManifestRef> {
	let patches: Patch[] = [];
	let end = 0;
	for (const { index, deleteCount, insert = [] } of splices) {
		if (
			!Number.isInteger(index) ||
			!Number.isInteger(deleteCount) ||
			index < end ||
			deleteCount < 0 ||
			index + deleteCount > root.count
		) {
			throw new RangeError("Invalid manifest splice range");
		}
		end = index + deleteCount;
		if (deleteCount || insert.length)
			patches.push({ from: index, to: end, items: insert });
	}
	if (!patches.length) return root;
	const level = getManifestNode(store, root).level;
	for (let at = 0; at <= level; at++)
		patches = await patchLevel(store, root, at, patches);
	return finishRoot(store, level, patches[0].items as ManifestRef[]);
}
