/**
 * Order index for the blocks of a document.
 *
 * `BlockTree` replaces the linear scans over `state.blocks`. It maps positions
 * to block ids and back in O(log N), and keeps a few numbers per block
 * (height, Markdown line count, word count, heading flag) with subtree sums,
 * so that "offset of block i", "block at scroll offset y", "block at source
 * line n" and "k-th heading" are O(log N) too.
 *
 * Layout: a B+ tree. Leaves hold 64–128 entries (only a root leaf may hold
 * fewer); a leaf keeps its ids in an array and the metrics in fixed-size typed
 * arrays. Branches hold up to 64 children and cache, per child, the subtree
 * sums of count, height, lines, words and headings, also in typed arrays. A
 * `Map` from id to leaf makes `indexOf` O(log N): find the leaf, scan it, then
 * walk up adding the counts of the left siblings.
 *
 * Integer sums are updated by exact deltas. Height sums are recomputed along
 * the changed path instead, so they never drift: every cached height is the
 * left-to-right sum of the values below it.
 *
 * See "BlockTree" in docs/design/2026-12-08-large-doc-collab-design.md.
 */

/** Prefix-sum index over item heights. */
export interface HeightIndex {
	readonly size: number;
	/** Sum of the heights of items [0, index). */
	offsetOf(index: number): number;
	/** Index of the item containing offset y, clamped to [0, size - 1]; -1 when empty. */
	indexAtOffset(y: number): number;
	heightOf(index: number): number;
	totalHeight(): number;
}

/** The numbers kept for each block. */
export interface BlockMetrics {
	/** Height in CSS pixels, measured or estimated; finite and >= 0. Default 0. */
	height: number;
	/** Whether `height` was measured rather than estimated. Default false. */
	measured: boolean;
	/** Markdown source lines (kept up to date in source mode only); integer >= 0. Default 0. */
	lines: number;
	/** Word count; integer >= 0. Default 0. */
	words: number;
	/** Whether the block is a heading (counted for the outline). Default false. */
	heading: boolean;
}

/** Sums over the whole list. */
export interface BlockTotals {
	count: number;
	height: number;
	lines: number;
	words: number;
	headings: number;
}

/**
 * A change to the block order in retain / insert / delete form, as emitted by
 * Yjs and Loro list events. Operations apply in sequence at a cursor that
 * starts at 0: `retain` skips old items, `delete` removes old items at the
 * cursor and `insert` adds items at the cursor. Items after the last
 * operation are kept.
 */
export type ListDelta = Array<
	{ retain: number } | { insert: readonly string[] } | { delete: number }
>;

/** Most entries a leaf holds. */
const LEAF_CAP = 128;
/** Fewest entries a non-root leaf holds. */
const LEAF_MIN = 64;
/** Most children a branch holds. */
const BRANCH_CAP = 64;
/** Fewest children a non-root branch holds. */
const BRANCH_MIN = 32;

/** Flag bits of an entry. */
const HEADING = 1;
const MEASURED = 2;

/** Metrics stored column-wise: heights, lines, words and flag bits. */
interface Columns {
	readonly hs: Float64Array;
	readonly ls: Uint32Array;
	readonly ws: Uint32Array;
	readonly fs: Uint8Array;
}

class Leaf implements Columns {
	readonly leaf = true;
	parent: Branch | null = null;
	/** Ids in order. */
	ids: string[] = [];
	readonly hs: Float64Array;
	readonly ls: Uint32Array;
	readonly ws: Uint32Array;
	readonly fs: Uint8Array;
	/** Sums over the entries; `count` always equals `ids.length`. */
	count = 0;
	height = 0;
	lines = 0;
	words = 0;
	headings = 0;

	constructor() {
		// One buffer for all columns: 8 + 4 + 4 + 1 bytes per entry.
		const buffer = new ArrayBuffer(LEAF_CAP * 17);
		this.hs = new Float64Array(buffer, 0, LEAF_CAP);
		this.ls = new Uint32Array(buffer, LEAF_CAP * 8, LEAF_CAP);
		this.ws = new Uint32Array(buffer, LEAF_CAP * 12, LEAF_CAP);
		this.fs = new Uint8Array(buffer, LEAF_CAP * 16, LEAF_CAP);
	}
}

class Branch {
	readonly leaf = false;
	parent: Branch | null = null;
	children: TreeNode[] = [];
	/** Per-child subtree sums, indexed like `children`. */
	readonly counts: Float64Array;
	readonly hs: Float64Array;
	readonly ls: Float64Array;
	readonly ws: Float64Array;
	readonly ds: Float64Array;
	/** Sums over the children. */
	count = 0;
	height = 0;
	lines = 0;
	words = 0;
	headings = 0;

	constructor() {
		const buffer = new ArrayBuffer(BRANCH_CAP * 8 * 5);
		this.counts = new Float64Array(buffer, 0, BRANCH_CAP);
		this.hs = new Float64Array(buffer, BRANCH_CAP * 8, BRANCH_CAP);
		this.ls = new Float64Array(buffer, BRANCH_CAP * 16, BRANCH_CAP);
		this.ws = new Float64Array(buffer, BRANCH_CAP * 24, BRANCH_CAP);
		this.ds = new Float64Array(buffer, BRANCH_CAP * 32, BRANCH_CAP);
	}
}

type TreeNode = Leaf | Branch;

/**
 * Chunked B+ tree over block ids with per-block metrics and subtree sums.
 * Ids must be unique; every method that adds ids throws on a duplicate.
 *
 * Mutations validate their arguments before changing anything, so a method
 * that throws leaves the tree as it was. `new BlockTree()` is an empty tree.
 */
export class BlockTree implements HeightIndex {
	private root: TreeNode = new Leaf();
	private readonly leafOf = new Map<string, Leaf>();
	/** Bumped whenever the order changes (not by metric updates); guards iterators. */
	private version = 0;
	/** In-leaf offset found by the last `seek`. */
	private at = 0;

	/**
	 * Builds a tree from ids in document order in O(N).
	 * @param metrics Metrics of each block; omitted fields take their defaults.
	 * @throws Error on a duplicate id; RangeError on an invalid metric.
	 */
	static from(
		ids: readonly string[],
		metrics?: (id: string, index: number) => Partial<BlockMetrics>,
	): BlockTree {
		const tree = new BlockTree();
		const n = ids.length;
		if (n === 0) return tree;
		const leafOf = tree.leafOf;
		const parts = Math.ceil(n / LEAF_CAP);
		const base = Math.floor(n / parts);
		const extra = n - base * parts;
		const leaves = new Array<TreeNode>(parts);
		let start = 0;
		for (let i = 0; i < parts; i++) {
			const end = start + base + (i < extra ? 1 : 0);
			const leaf = new Leaf();
			const chunkIds = ids.slice(start, end);
			leaf.ids = chunkIds;
			for (let j = 0; j < chunkIds.length; j++) leafOf.set(chunkIds[j], leaf);
			if (leafOf.size !== end) throw duplicateId(findDuplicate(ids));
			if (metrics) {
				for (let j = 0; j < chunkIds.length; j++) {
					writeMetrics(leaf, j, metrics(chunkIds[j], start + j));
				}
				refreshLeaf(leaf);
			} else {
				leaf.count = chunkIds.length;
			}
			leaves[i] = leaf;
			start = end;
		}
		tree.root = buildUp(leaves);
		return tree;
	}

	/* ------------------------------- order -------------------------------- */

	/** Number of blocks. */
	get size(): number {
		return this.root.count;
	}

	/**
	 * Id at `index`. O(log N).
	 * @throws RangeError unless 0 <= index < size.
	 */
	idAt(index: number): string {
		checkIndex(index, this.root.count - 1, "idAt");
		const leaf = this.seek(index);
		return leaf.ids[this.at];
	}

	/** Position of `id`, or -1 when absent. O(log N). */
	indexOf(id: string): number {
		const leaf = this.leafOf.get(id);
		if (leaf === undefined) return -1;
		let index = leaf.ids.indexOf(id);
		let child: TreeNode = leaf;
		let parent = leaf.parent;
		while (parent !== null) {
			const { children, counts } = parent;
			for (let c = 0; children[c] !== child; c++) index += counts[c];
			child = parent;
			parent = parent.parent;
		}
		return index;
	}

	has(id: string): boolean {
		return this.leafOf.has(id);
	}

	/**
	 * Inserts `ids` before position `index`. O(log N + ids.length).
	 * @param metrics Metrics of each new block; omitted fields take their defaults.
	 * @throws RangeError unless 0 <= index <= size, or on an invalid metric;
	 *   Error when an id is already present or repeated in `ids`.
	 */
	insert(
		index: number,
		ids: readonly string[],
		metrics?: (id: string) => Partial<BlockMetrics>,
	): void {
		checkIndex(index, this.root.count, "insert");
		if (ids.length === 0) return;
		this.assertNew(ids);
		let columns: Columns | undefined;
		if (metrics) {
			columns = newColumns(ids.length);
			for (let t = 0; t < ids.length; t++) {
				writeMetrics(columns, t, metrics(ids[t]));
			}
		}
		this.insertBatch(index, ids, columns);
		this.version++;
	}

	/**
	 * Removes `count` blocks starting at `index` and returns their ids.
	 * O(count + log N) for a single leaf; bulk removals rebalance as they go.
	 * @throws RangeError unless both are integers with 0 <= index and
	 *   index + count <= size.
	 */
	remove(index: number, count: number): string[] {
		const size = this.root.count;
		if (
			!Number.isInteger(index) ||
			!Number.isInteger(count) ||
			index < 0 ||
			count < 0 ||
			index + count > size
		) {
			throw new RangeError(
				`BlockTree.remove: range starting at ${index} with count ${count} exceeds size ${size}`,
			);
		}
		const out: string[] = [];
		if (count === 0) return out;
		this.removeRange(index, count, out);
		this.version++;
		return out;
	}

	/**
	 * Moves the given blocks, in document order, so that they sit before the
	 * block that was at `toIndex` in the original list (`EditorStore.move`
	 * semantics). Unknown and repeated ids are ignored; `toIndex` past the end
	 * means "at the end". Metrics travel with the blocks.
	 * O((k + runs) · log N) for k moved blocks.
	 * @throws RangeError when `toIndex` is negative or not an integer.
	 */
	move(ids: readonly string[], toIndex: number): void {
		if (!Number.isInteger(toIndex) || toIndex < 0) {
			throw new RangeError(`BlockTree.move: invalid index ${toIndex}`);
		}
		const to = Math.min(toIndex, this.root.count);
		const found: { at: number; id: string }[] = [];
		const seen = new Set<string>();
		for (const id of ids) {
			if (seen.has(id)) continue;
			seen.add(id);
			const at = this.indexOf(id);
			if (at >= 0) found.push({ at, id });
		}
		const k = found.length;
		if (k === 0) return;
		found.sort((a, b) => a.at - b.at);
		let before = 0;
		while (before < k && found[before].at < to) before++;
		const target = to - before;
		// Already a contiguous run at the target: nothing changes.
		if (found[0].at === target && found[k - 1].at - found[0].at === k - 1) {
			return;
		}
		const movedIds = found.map((f) => f.id);
		const columns = newColumns(k);
		for (let t = 0; t < k; t++) this.copyOut(movedIds[t], columns, t);
		// Remove maximal runs right to left so that earlier positions stay valid.
		let end = k;
		while (end > 0) {
			let start = end - 1;
			while (start > 0 && found[start - 1].at === found[start].at - 1) start--;
			this.removeRange(found[start].at, end - start, null);
			end = start;
		}
		this.insertBatch(target, movedIds, columns);
		this.version++;
	}

	/**
	 * Applies a list change event. Reinserted ids keep their metrics, and new
	 * ids start with default metrics.
	 * @throws TypeError on a malformed operation; RangeError when the delta
	 *   reaches past the end of the list; Error when it inserts an id that is
	 *   present and not deleted, or the same id twice.
	 */
	applyDelta(delta: ListDelta): void {
		// Resolve the operations against the old list.
		const deletes: number[] = []; // [start, end) pairs, ascending
		const inserts: { at: number; ids: readonly string[] }[] = [];
		let cursor = 0;
		let inserted = 0;
		for (const op of delta) {
			if ("retain" in op) {
				checkCount(op.retain, "retain");
				cursor += op.retain;
			} else if ("delete" in op) {
				checkCount(op.delete, "delete");
				if (op.delete > 0) deletes.push(cursor, cursor + op.delete);
				cursor += op.delete;
			} else if ("insert" in op && Array.isArray(op.insert)) {
				if (op.insert.length > 0) inserts.push({ at: cursor, ids: op.insert });
				inserted += op.insert.length;
			} else {
				throw new TypeError("BlockTree.applyDelta: malformed operation");
			}
		}
		if (cursor > this.root.count) {
			throw new RangeError(
				`BlockTree.applyDelta: delta covers ${cursor} items; size is ${this.root.count}`,
			);
		}
		// Validate the inserted ids and gather their metrics before any change.
		const seen = inserted > 1 ? new Set<string>() : null;
		const batches: (Columns | undefined)[] = [];
		for (const { ids } of inserts) {
			let columns: Columns | undefined;
			for (let t = 0; t < ids.length; t++) {
				const id = ids[t];
				if (seen !== null) {
					if (seen.has(id)) throw duplicateId(id);
					seen.add(id);
				}
				if (this.leafOf.has(id)) {
					if (!inRanges(deletes, this.indexOf(id))) throw duplicateId(id);
					columns ??= newColumns(ids.length);
					this.copyOut(id, columns, t);
				}
			}
			batches.push(columns);
		}
		if (deletes.length === 0 && inserts.length === 0) return;
		for (let r = deletes.length - 2; r >= 0; r -= 2) {
			this.removeRange(deletes[r], deletes[r + 1] - deletes[r], null);
		}
		// An insert anchored at old position `at` lands after the survivors
		// before `at` and after everything inserted earlier.
		let removedBefore = 0;
		let addedBefore = 0;
		let r = 0;
		for (let q = 0; q < inserts.length; q++) {
			const { at, ids } = inserts[q];
			while (r < deletes.length && deletes[r + 1] <= at) {
				removedBefore += deletes[r + 1] - deletes[r];
				r += 2;
			}
			this.insertBatch(at - removedBefore + addedBefore, ids, batches[q]);
			addedBefore += ids.length;
		}
		this.version++;
	}

	/**
	 * Ids in [from, to), with `Array.prototype.slice` semantics (negative
	 * values count from the end; out-of-range values clamp).
	 * O(log N + to - from).
	 */
	slice(from: number, to: number): string[] {
		const size = this.root.count;
		const a = sliceIndex(from, size);
		const b = sliceIndex(to, size);
		const out: string[] = [];
		if (a >= b) return out;
		let leaf: Leaf | null = this.seek(a);
		let j = this.at;
		let left = b - a;
		while (leaf !== null && left > 0) {
			const ids = leaf.ids;
			const end = Math.min(ids.length, j + left);
			for (let q = j; q < end; q++) out.push(ids[q]);
			left -= end - j;
			j = 0;
			leaf = nextLeaf(leaf);
		}
		return out;
	}

	/**
	 * Ids in document order. The tree must not be reordered while iterating
	 * (metric updates are fine); the iterator throws if it is.
	 */
	*[Symbol.iterator](): Generator<string, void, undefined> {
		const version = this.version;
		let leaf: Leaf | null = firstLeaf(this.root);
		while (leaf !== null) {
			const ids = leaf.ids;
			for (let j = 0; j < ids.length; j++) {
				yield ids[j];
				if (this.version !== version) {
					throw new Error("BlockTree: the order changed during iteration");
				}
			}
			leaf = nextLeaf(leaf);
		}
	}

	/* ------------------------------ metrics ------------------------------- */

	/**
	 * Metrics of `id`. O(log N).
	 * @throws Error when `id` is absent.
	 */
	metricsOf(id: string): BlockMetrics {
		const leaf = this.leafOf.get(id);
		if (leaf === undefined) throw unknownId(id);
		const j = leaf.ids.indexOf(id);
		const flags = leaf.fs[j];
		return {
			height: leaf.hs[j],
			measured: (flags & MEASURED) !== 0,
			lines: leaf.ls[j],
			words: leaf.ws[j],
			heading: (flags & HEADING) !== 0,
		};
	}

	/**
	 * Updates some metrics of `id`. O(log N).
	 * @throws Error when `id` is absent; RangeError on an invalid value.
	 */
	setMetrics(id: string, patch: Partial<BlockMetrics>): void {
		const leaf = this.leafOf.get(id);
		if (leaf === undefined) throw unknownId(id);
		const { height, measured, lines, words, heading } = patch;
		if (height !== undefined) checkHeight(height);
		if (lines !== undefined) checkMetricCount(lines, "lines");
		if (words !== undefined) checkMetricCount(words, "words");
		const j = leaf.ids.indexOf(id);
		if (height !== undefined && height !== leaf.hs[j]) {
			leaf.hs[j] = height;
			leaf.height = sum(leaf.hs, leaf.count);
		}
		if (lines !== undefined) {
			leaf.lines += lines - leaf.ls[j];
			leaf.ls[j] = lines;
		}
		if (words !== undefined) {
			leaf.words += words - leaf.ws[j];
			leaf.ws[j] = words;
		}
		let flags = leaf.fs[j];
		if (measured !== undefined) {
			flags = measured ? flags | MEASURED : flags & ~MEASURED;
		}
		if (heading !== undefined) {
			const next = heading ? flags | HEADING : flags & ~HEADING;
			leaf.headings += (next & HEADING) - (flags & HEADING);
			flags = next;
		}
		leaf.fs[j] = flags;
		this.propagate(leaf);
	}

	/** Sums over the whole list. O(1). */
	totals(): BlockTotals {
		const { count, height, lines, words, headings } = this.root;
		return { count, height, lines, words, headings };
	}

	/* ------------------------------ heights ------------------------------- */

	/**
	 * Sum of the heights of blocks [0, index); `index` clamps to [0, size].
	 * O(log N).
	 * @throws RangeError when `index` is not an integer.
	 */
	offsetOf(index: number): number {
		const root = this.root;
		let rest = clampBoundary(index, root.count, "offsetOf");
		if (rest === root.count) return root.height;
		let node: TreeNode = root;
		let acc = 0;
		while (!node.leaf) {
			const { counts, hs } = node;
			let c = 0;
			while (rest >= counts[c]) {
				rest -= counts[c];
				acc += hs[c];
				c++;
			}
			node = node.children[c];
		}
		const hs = node.hs;
		for (let j = 0; j < rest; j++) acc += hs[j];
		return acc;
	}

	/**
	 * Index of the block whose box [offsetOf(i), offsetOf(i + 1)) contains `y`,
	 * i.e. the first block that ends after `y`; zero-height blocks never match.
	 * Clamped to [0, size - 1]; -1 when empty. O(log N).
	 */
	indexAtOffset(y: number): number {
		const root = this.root;
		if (root.count === 0) return -1;
		if (y >= root.height) return root.count - 1;
		let node: TreeNode = root;
		let index = 0;
		let acc = 0;
		while (!node.leaf) {
			const { counts, hs } = node;
			const last = node.children.length - 1;
			let c = 0;
			while (c < last && acc + hs[c] <= y) {
				acc += hs[c];
				index += counts[c];
				c++;
			}
			node = node.children[c];
		}
		const hs = node.hs;
		const last = node.count - 1;
		let j = 0;
		while (j < last && acc + hs[j] <= y) {
			acc += hs[j];
			j++;
		}
		return index + j;
	}

	/**
	 * Height of the block at `index`. O(log N).
	 * @throws RangeError unless 0 <= index < size.
	 */
	heightOf(index: number): number {
		checkIndex(index, this.root.count - 1, "heightOf");
		const leaf = this.seek(index);
		return leaf.hs[this.at];
	}

	/** Sum of all heights. O(1). */
	totalHeight(): number {
		return this.root.height;
	}

	/* ------------------------------- lines -------------------------------- */

	/**
	 * Sum of the line counts of blocks [0, index), i.e. the first source line
	 * of block `index`; `index` clamps to [0, size]. O(log N).
	 * @throws RangeError when `index` is not an integer.
	 */
	lineOf(index: number): number {
		const root = this.root;
		let rest = clampBoundary(index, root.count, "lineOf");
		if (rest === root.count) return root.lines;
		let node: TreeNode = root;
		let acc = 0;
		while (!node.leaf) {
			const { counts, ls } = node;
			let c = 0;
			while (rest >= counts[c]) {
				rest -= counts[c];
				acc += ls[c];
				c++;
			}
			node = node.children[c];
		}
		const ls = node.ls;
		for (let j = 0; j < rest; j++) acc += ls[j];
		return acc;
	}

	/**
	 * Index of the block containing source line `line` (0-based): the first
	 * block whose lines end after it. Clamped to [0, size - 1]; -1 when empty.
	 * O(log N).
	 */
	indexAtLine(line: number): number {
		const root = this.root;
		if (root.count === 0) return -1;
		if (line >= root.lines) return root.count - 1;
		let node: TreeNode = root;
		let index = 0;
		let acc = 0;
		while (!node.leaf) {
			const { counts, ls } = node;
			const last = node.children.length - 1;
			let c = 0;
			while (c < last && acc + ls[c] <= line) {
				acc += ls[c];
				index += counts[c];
				c++;
			}
			node = node.children[c];
		}
		const ls = node.ls;
		const last = node.count - 1;
		let j = 0;
		while (j < last && acc + ls[j] <= line) {
			acc += ls[j];
			j++;
		}
		return index + j;
	}

	/* ------------------------------ headings ------------------------------ */

	/**
	 * Number of headings among blocks [0, index); `index` clamps to [0, size].
	 * O(log N).
	 * @throws RangeError when `index` is not an integer.
	 */
	headingsBefore(index: number): number {
		const root = this.root;
		let rest = clampBoundary(index, root.count, "headingsBefore");
		if (rest === root.count) return root.headings;
		let node: TreeNode = root;
		let acc = 0;
		while (!node.leaf) {
			const { counts, ds } = node;
			let c = 0;
			while (rest >= counts[c]) {
				rest -= counts[c];
				acc += ds[c];
				c++;
			}
			node = node.children[c];
		}
		const fs = node.fs;
		for (let j = 0; j < rest; j++) acc += fs[j] & HEADING;
		return acc;
	}

	/** Index of the `k`-th heading (0-based), or -1 when there is none. O(log N). */
	headingAt(k: number): number {
		const root = this.root;
		if (!Number.isInteger(k) || k < 0 || k >= root.headings) return -1;
		let node: TreeNode = root;
		let rest = k;
		let index = 0;
		while (!node.leaf) {
			const { counts, ds } = node;
			let c = 0;
			while (rest >= ds[c]) {
				rest -= ds[c];
				index += counts[c];
				c++;
			}
			node = node.children[c];
		}
		const fs = node.fs;
		for (let j = 0; j < node.count; j++) {
			if (fs[j] & HEADING) {
				if (rest === 0) return index + j;
				rest--;
			}
		}
		return -1;
	}

	/* ------------------------------- debug -------------------------------- */

	/**
	 * Checks every structural invariant: leaf and branch fill, uniform depth,
	 * parent links, cached sums (exactly, heights included) and the id map.
	 * O(N); for tests and debugging.
	 * @throws Error describing the first violation found.
	 */
	validate(): void {
		const root = this.root;
		if (root.parent !== null) fail("the root has a parent");
		let leafDepth = -1;
		let entries = 0;
		const visit = (node: TreeNode, depth: number): void => {
			if (node.leaf) {
				if (leafDepth < 0) leafDepth = depth;
				if (depth !== leafDepth) fail("leaves at different depths");
				const n = node.ids.length;
				if (node.count !== n) fail("leaf count differs from its ids");
				if (n > LEAF_CAP || (node !== root && n < LEAF_MIN)) {
					fail(`leaf with ${n} entries`);
				}
				let h = 0;
				let l = 0;
				let w = 0;
				let d = 0;
				for (let j = 0; j < n; j++) {
					const id = node.ids[j];
					if (this.leafOf.get(id) !== node) fail(`stale map entry for "${id}"`);
					if (node.fs[j] & ~(HEADING | MEASURED)) fail("unknown flag bits");
					h += node.hs[j];
					l += node.ls[j];
					w += node.ws[j];
					d += node.fs[j] & HEADING;
				}
				if (
					node.height !== h ||
					node.lines !== l ||
					node.words !== w ||
					node.headings !== d
				) {
					fail("stale leaf sums");
				}
				entries += n;
				return;
			}
			const len = node.children.length;
			if (len > BRANCH_CAP || len < (node === root ? 2 : BRANCH_MIN)) {
				fail(`branch with ${len} children`);
			}
			let c = 0;
			let h = 0;
			let l = 0;
			let w = 0;
			let d = 0;
			for (let i = 0; i < len; i++) {
				const child: TreeNode = node.children[i];
				if (child.parent !== node) fail("broken parent link");
				visit(child, depth + 1);
				if (
					node.counts[i] !== child.count ||
					node.hs[i] !== child.height ||
					node.ls[i] !== child.lines ||
					node.ws[i] !== child.words ||
					node.ds[i] !== child.headings
				) {
					fail("stale child sums");
				}
				c += child.count;
				h += child.height;
				l += child.lines;
				w += child.words;
				d += child.headings;
			}
			if (
				node.count !== c ||
				node.height !== h ||
				node.lines !== l ||
				node.words !== w ||
				node.headings !== d
			) {
				fail("stale branch sums");
			}
		};
		visit(root, 0);
		if (entries !== this.leafOf.size) fail("the id map has extra entries");
	}

	/* ------------------------------ internals ----------------------------- */

	/**
	 * Descends to the leaf holding position `index` and stores the in-leaf
	 * offset in `this.at`. `index === size` lands after the last entry.
	 */
	private seek(index: number): Leaf {
		let node: TreeNode = this.root;
		let rest = index;
		while (!node.leaf) {
			const counts = node.counts;
			const last = node.children.length - 1;
			let c = 0;
			while (c < last && rest >= counts[c]) {
				rest -= counts[c];
				c++;
			}
			node = node.children[c];
		}
		this.at = rest;
		return node;
	}

	/** Throws when an id is present or repeated. */
	private assertNew(ids: readonly string[]): void {
		const leafOf = this.leafOf;
		if (ids.length === 1) {
			if (leafOf.has(ids[0])) throw duplicateId(ids[0]);
			return;
		}
		const seen = new Set<string>();
		for (const id of ids) {
			if (leafOf.has(id) || seen.has(id)) throw duplicateId(id);
			seen.add(id);
		}
	}

	/** Copies an existing block's metrics into an insertion batch. */
	private copyOut(id: string, columns: Columns, t: number): void {
		const leaf = this.leafOf.get(id);
		if (leaf === undefined) throw unknownId(id);
		const j = leaf.ids.indexOf(id);
		columns.hs[t] = leaf.hs[j];
		columns.ls[t] = leaf.ls[j];
		columns.ws[t] = leaf.ws[j];
		columns.fs[t] = leaf.fs[j];
	}

	/** Inserts validated entries before position `index`. */
	private insertBatch(
		index: number,
		inserted: readonly string[],
		columns?: Columns,
	): void {
		const k = inserted.length;
		const leafOf = this.leafOf;
		const leaf = this.seek(index);
		const p = this.at;
		const n = leaf.count;
		if (n + k <= LEAF_CAP) {
			shiftColumns(leaf, p + k, p, n);
			if (columns) {
				leaf.hs.set(columns.hs, p);
				leaf.ls.set(columns.ls, p);
				leaf.ws.set(columns.ws, p);
				leaf.fs.set(columns.fs, p);
			} else {
				leaf.hs.fill(0, p, p + k);
				leaf.ls.fill(0, p, p + k);
				leaf.ws.fill(0, p, p + k);
				leaf.fs.fill(0, p, p + k);
			}
			leaf.ids.splice(p, 0, ...inserted);
			for (const id of inserted) leafOf.set(id, leaf);
			refreshLeaf(leaf);
			this.propagate(leaf);
			return;
		}
		// Overflow: lay out old and new entries in order, then cut them into
		// leaves of near-equal size. The first one reuses `leaf`.
		const total = n + k;
		const ids = leaf.ids.slice(0, p).concat(inserted, leaf.ids.slice(p));
		const all = newColumns(total);
		copyColumns(leaf, 0, p, all, 0);
		if (columns) copyColumns(columns, 0, k, all, p);
		copyColumns(leaf, p, n, all, p + k);
		const parts = Math.ceil(total / LEAF_CAP);
		const base = Math.floor(total / parts);
		const extra = total - base * parts;
		const fresh: Leaf[] = [];
		let start = 0;
		for (let q = 0; q < parts; q++) {
			const end = start + base + (q < extra ? 1 : 0);
			const target = q === 0 ? leaf : new Leaf();
			target.ids = ids.slice(start, end);
			copyColumns(all, start, end, target, 0);
			refreshLeaf(target);
			if (q > 0) {
				for (const id of target.ids) leafOf.set(id, target);
				fresh.push(target);
			}
			start = end;
		}
		// New ids that stayed in the first leaf.
		const stay = Math.min(p + k, leaf.count);
		for (let t = p; t < stay; t++) leafOf.set(ids[t], leaf);
		this.insertSiblings(leaf, fresh);
	}

	/**
	 * Places `fresh` (new nodes of the same level) right after `node`, whose
	 * sums may have changed, splitting ancestors as needed.
	 */
	private insertSiblings(node: TreeNode, fresh: TreeNode[]): void {
		const parent = node.parent;
		if (parent === null) {
			this.root = buildUp([node, ...fresh]);
			return;
		}
		const at = parent.children.indexOf(node) + 1;
		if (parent.children.length + fresh.length <= BRANCH_CAP) {
			parent.children.splice(at, 0, ...fresh);
			refreshBranch(parent);
			this.propagate(parent);
			return;
		}
		const children = parent.children
			.slice(0, at)
			.concat(fresh, parent.children.slice(at));
		const groups = chunk(children, Math.ceil(children.length / BRANCH_CAP));
		parent.children = groups[0];
		refreshBranch(parent);
		const siblings: Branch[] = [];
		for (let g = 1; g < groups.length; g++) {
			const branch = new Branch();
			branch.children = groups[g];
			refreshBranch(branch);
			siblings.push(branch);
		}
		this.insertSiblings(parent, siblings);
	}

	/** Removes entries [index, index + count), appending their ids to `out`. */
	private removeRange(
		index: number,
		count: number,
		out: string[] | null,
	): void {
		const leafOf = this.leafOf;
		let left = count;
		while (left > 0) {
			const leaf = this.seek(index);
			const p = this.at;
			const n = leaf.count;
			const take = Math.min(left, n - p);
			const ids = leaf.ids;
			for (let j = p; j < p + take; j++) {
				leafOf.delete(ids[j]);
				if (out !== null) out.push(ids[j]);
			}
			left -= take;
			const parent = leaf.parent;
			if (take === n && parent !== null) {
				// The whole leaf goes.
				parent.children.splice(parent.children.indexOf(leaf), 1);
				leaf.parent = null;
				refreshBranch(parent);
				this.fixBranch(parent);
			} else {
				ids.splice(p, take);
				shiftColumns(leaf, p, p + take, n);
				refreshLeaf(leaf);
				this.fixLeaf(leaf);
			}
		}
	}

	/** Restores the fill of a leaf that lost entries, then updates the sums above. */
	private fixLeaf(leaf: Leaf): void {
		const parent = leaf.parent;
		if (parent === null || leaf.count >= LEAF_MIN) {
			this.propagate(leaf);
			return;
		}
		const siblings = parent.children;
		const i = siblings.indexOf(leaf);
		const l = i + 1 < siblings.length ? i : i - 1;
		const left = siblings[l] as Leaf;
		const right = siblings[l + 1] as Leaf;
		if (left.count + right.count <= LEAF_CAP) {
			transfer(right, 0, right.count, left, left.count, this.leafOf);
			refreshLeaf(left);
			siblings.splice(l + 1, 1);
			right.parent = null;
			refreshBranch(parent);
			this.fixBranch(parent);
			return;
		}
		const half = (left.count + right.count) >> 1;
		if (left.count < half) {
			transfer(right, 0, half - left.count, left, left.count, this.leafOf);
		} else {
			transfer(left, half, left.count - half, right, 0, this.leafOf);
		}
		refreshLeaf(left);
		refreshLeaf(right);
		refreshBranch(parent);
		this.propagate(parent);
	}

	/**
	 * Restores the fill of a branch whose children changed (its own sums are
	 * already fresh), then updates the sums above. Collapses a root with a
	 * single child.
	 */
	private fixBranch(branch: Branch): void {
		const parent = branch.parent;
		if (parent === null) {
			if (branch.children.length === 1) {
				const only = branch.children[0];
				only.parent = null;
				this.root = only;
			}
			return;
		}
		if (branch.children.length >= BRANCH_MIN) {
			this.propagate(branch);
			return;
		}
		const siblings = parent.children;
		const i = siblings.indexOf(branch);
		const l = i + 1 < siblings.length ? i : i - 1;
		const left = siblings[l] as Branch;
		const right = siblings[l + 1] as Branch;
		const all = left.children.concat(right.children);
		if (all.length <= BRANCH_CAP) {
			left.children = all;
			refreshBranch(left);
			siblings.splice(l + 1, 1);
			right.parent = null;
			refreshBranch(parent);
			this.fixBranch(parent);
			return;
		}
		const half = all.length >> 1;
		left.children = all.slice(0, half);
		right.children = all.slice(half);
		refreshBranch(left);
		refreshBranch(right);
		refreshBranch(parent);
		this.propagate(parent);
	}

	/**
	 * Copies the sums of `node` into its parent's slot and carries the change
	 * up to the root, stopping early once nothing changes.
	 */
	private propagate(node: TreeNode): void {
		let child: TreeNode = node;
		let parent = child.parent;
		while (parent !== null) {
			const i = parent.children.indexOf(child);
			const dc = child.count - parent.counts[i];
			const dl = child.lines - parent.ls[i];
			const dw = child.words - parent.ws[i];
			const dd = child.headings - parent.ds[i];
			const sameHeight = child.height === parent.hs[i];
			if (dc === 0 && dl === 0 && dw === 0 && dd === 0 && sameHeight) return;
			parent.counts[i] = child.count;
			parent.ls[i] = child.lines;
			parent.ws[i] = child.words;
			parent.ds[i] = child.headings;
			parent.count += dc;
			parent.lines += dl;
			parent.words += dw;
			parent.headings += dd;
			if (!sameHeight) {
				parent.hs[i] = child.height;
				parent.height = sum(parent.hs, parent.children.length);
			}
			child = parent;
			parent = child.parent;
		}
	}
}

/* -------------------------------- helpers -------------------------------- */

function fail(message: string): never {
	throw new Error(`BlockTree invariant broken: ${message}`);
}

function duplicateId(id: string): Error {
	return new Error(`BlockTree: duplicate id "${id}"`);
}

function unknownId(id: string): Error {
	return new Error(`BlockTree: unknown id "${id}"`);
}

function findDuplicate(ids: readonly string[]): string {
	const seen = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) return id;
		seen.add(id);
	}
	return "";
}

/** Throws unless `index` is an integer in [0, max]. */
function checkIndex(index: number, max: number, method: string): void {
	if (!Number.isInteger(index) || index < 0 || index > max) {
		throw new RangeError(
			`BlockTree.${method}: index ${index} is outside [0, ${max}]`,
		);
	}
}

/** Clamps an integer boundary position to [0, size]. */
function clampBoundary(index: number, size: number, method: string): number {
	if (!Number.isInteger(index)) {
		throw new RangeError(
			`BlockTree.${method}: index ${index} is not an integer`,
		);
	}
	return index < 0 ? 0 : Math.min(index, size);
}

/** Normalizes a `slice` argument like `Array.prototype.slice` does. */
function sliceIndex(index: number, size: number): number {
	const i = Math.trunc(index) || 0;
	return i < 0 ? Math.max(size + i, 0) : Math.min(i, size);
}

/** Throws unless a delta count is a non-negative integer. */
function checkCount(value: number, op: string): void {
	if (!Number.isInteger(value) || value < 0) {
		throw new RangeError(`BlockTree.applyDelta: invalid ${op} count ${value}`);
	}
}

function checkHeight(height: number): void {
	if (!(Number.isFinite(height) && height >= 0)) {
		throw new RangeError(`BlockTree: invalid height ${height}`);
	}
}

/** Throws unless `value` is an integer in [0, 2^32). */
function checkMetricCount(value: number, field: string): void {
	if (value >>> 0 !== value) {
		throw new RangeError(`BlockTree: invalid ${field} ${value}`);
	}
}

/** Writes metrics into slot `j` of zero-filled columns, validating them. */
function writeMetrics(
	columns: Columns,
	j: number,
	metrics: Partial<BlockMetrics> | undefined,
): void {
	if (!metrics) return;
	const { height, measured, lines, words, heading } = metrics;
	if (height !== undefined) {
		checkHeight(height);
		columns.hs[j] = height;
	}
	if (lines !== undefined) {
		checkMetricCount(lines, "lines");
		columns.ls[j] = lines;
	}
	if (words !== undefined) {
		checkMetricCount(words, "words");
		columns.ws[j] = words;
	}
	columns.fs[j] = (heading ? HEADING : 0) | (measured ? MEASURED : 0);
}

function newColumns(n: number): Columns {
	const buffer = new ArrayBuffer(n * 17);
	return {
		hs: new Float64Array(buffer, 0, n),
		ls: new Uint32Array(buffer, n * 8, n),
		ws: new Uint32Array(buffer, n * 12, n),
		fs: new Uint8Array(buffer, n * 16, n),
	};
}

/** Whether `i` lies in one of the ascending, disjoint [start, end) pairs. */
function inRanges(ranges: number[], i: number): boolean {
	let lo = 0;
	let hi = ranges.length / 2;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (ranges[2 * mid + 1] <= i) lo = mid + 1;
		else hi = mid;
	}
	return 2 * lo < ranges.length && ranges[2 * lo] <= i;
}

function sum(values: Float64Array, n: number): number {
	let s = 0;
	for (let i = 0; i < n; i++) s += values[i];
	return s;
}

/** Recomputes the sums of a leaf from its entries. */
function refreshLeaf(leaf: Leaf): void {
	const { hs, ls, ws, fs } = leaf;
	const n = leaf.ids.length;
	let h = 0;
	let l = 0;
	let w = 0;
	let d = 0;
	for (let j = 0; j < n; j++) {
		h += hs[j];
		l += ls[j];
		w += ws[j];
		d += fs[j] & HEADING;
	}
	leaf.count = n;
	leaf.height = h;
	leaf.lines = l;
	leaf.words = w;
	leaf.headings = d;
}

/** Rewrites the child slots and sums of a branch, and its children's parent links. */
function refreshBranch(branch: Branch): void {
	const { children, counts, hs, ls, ws, ds } = branch;
	let c = 0;
	let h = 0;
	let l = 0;
	let w = 0;
	let d = 0;
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		child.parent = branch;
		counts[i] = child.count;
		hs[i] = child.height;
		ls[i] = child.lines;
		ws[i] = child.words;
		ds[i] = child.headings;
		c += child.count;
		h += child.height;
		l += child.lines;
		w += child.words;
		d += child.headings;
	}
	branch.count = c;
	branch.height = h;
	branch.lines = l;
	branch.words = w;
	branch.headings = d;
}

/** Moves column values [start, end) to `target` within the same columns. */
function shiftColumns(
	columns: Columns,
	target: number,
	start: number,
	end: number,
): void {
	columns.hs.copyWithin(target, start, end);
	columns.ls.copyWithin(target, start, end);
	columns.ws.copyWithin(target, start, end);
	columns.fs.copyWithin(target, start, end);
}

/** Copies column values [from, to) of `src` to position `at` of `dst`. */
function copyColumns(
	src: Columns,
	from: number,
	to: number,
	dst: Columns,
	at: number,
): void {
	dst.hs.set(src.hs.subarray(from, to), at);
	dst.ls.set(src.ls.subarray(from, to), at);
	dst.ws.set(src.ws.subarray(from, to), at);
	dst.fs.set(src.fs.subarray(from, to), at);
}

/**
 * Moves entries [from, from + n) of `src` to position `at` of `dst` and
 * re-points their ids. Both leaves' sums are left stale.
 */
function transfer(
	src: Leaf,
	from: number,
	n: number,
	dst: Leaf,
	at: number,
	leafOf: Map<string, Leaf>,
): void {
	shiftColumns(dst, at + n, at, dst.ids.length);
	copyColumns(src, from, from + n, dst, at);
	shiftColumns(src, from, from + n, src.ids.length);
	const moved = src.ids.splice(from, n);
	dst.ids.splice(at, 0, ...moved);
	for (const id of moved) leafOf.set(id, dst);
}

/** Splits `items` into `parts` consecutive runs whose lengths differ by at most one. */
function chunk<T>(items: readonly T[], parts: number): T[][] {
	const out: T[][] = [];
	const base = Math.floor(items.length / parts);
	const extra = items.length - base * parts;
	let start = 0;
	for (let i = 0; i < parts; i++) {
		const end = start + base + (i < extra ? 1 : 0);
		out.push(items.slice(start, end));
		start = end;
	}
	return out;
}

/** Stacks branches over `nodes` (all of one level) until a single root is left. */
function buildUp(nodes: TreeNode[]): TreeNode {
	let level = nodes;
	while (level.length > 1) {
		const next: TreeNode[] = [];
		for (const group of chunk(level, Math.ceil(level.length / BRANCH_CAP))) {
			const branch = new Branch();
			branch.children = group;
			refreshBranch(branch);
			next.push(branch);
		}
		level = next;
	}
	const root = level[0];
	root.parent = null;
	return root;
}

function firstLeaf(node: TreeNode): Leaf {
	let n = node;
	while (!n.leaf) n = n.children[0];
	return n;
}

function nextLeaf(leaf: Leaf): Leaf | null {
	let child: TreeNode = leaf;
	let parent = leaf.parent;
	while (parent !== null) {
		const i = parent.children.indexOf(child);
		if (i + 1 < parent.children.length)
			return firstLeaf(parent.children[i + 1]);
		child = parent;
		parent = parent.parent;
	}
	return null;
}
