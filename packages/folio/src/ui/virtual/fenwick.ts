import type { MutableHeightIndex } from "./types";

const MIN_CAPACITY = 16;

/** Heights must be finite and non-negative; anything else counts as 0. */
function clean(height: number): number {
	return height > 0 && height < Number.POSITIVE_INFINITY ? height : 0;
}

/** Largest power of two that is <= n (n >= 1). */
function topBit(n: number): number {
	return n > 0 ? 2 ** (31 - Math.clz32(n)) : 0;
}

/**
 * Item heights in a Fenwick (binary indexed) tree: prefix sums, offset
 * lookups and single-height updates take O(log n). Inserting or removing
 * items rebuilds the tree in O(n), which is fine for a stand-in until
 * BlockTree takes over, and for tests.
 *
 * Heights that are negative, NaN or infinite are stored as 0.
 */
export class FenwickHeights implements MutableHeightIndex {
	/** Raw heights; only the first `n` entries are in use. */
	private values: Float64Array;
	/** 1-based: `tree[i]` is the sum of values (i - lowbit(i), i]. */
	private tree: Float64Array;
	private n = 0;
	/** Largest power of two <= n, where the offset search starts. */
	private top = 0;

	constructor(heights: ArrayLike<number> = []) {
		this.n = heights.length;
		this.values = new Float64Array(Math.max(MIN_CAPACITY, this.n));
		for (let i = 0; i < this.n; i++) this.values[i] = clean(heights[i]);
		this.tree = new Float64Array(this.values.length + 1);
		this.rebuild();
	}

	/** `count` items of the same height. */
	static filled(count: number, height: number): FenwickHeights {
		const heights = new FenwickHeights();
		const size = Math.max(0, Math.floor(count)) || 0;
		heights.reserve(size);
		heights.n = size;
		heights.values.fill(clean(height), 0, size);
		heights.rebuild();
		return heights;
	}

	get size(): number {
		return this.n;
	}

	heightOf(index: number): number {
		return index >= 0 && index < this.n ? (this.values[index] ?? 0) : 0;
	}

	/** Sum of the heights of items [0, index); the index is clamped to [0, size]. */
	offsetOf(index: number): number {
		if (!(index > 0)) return 0;
		return this.prefix(Math.min(Math.floor(index), this.n));
	}

	/**
	 * Index of the item containing offset y: the item whose
	 * [offset, offset + height) holds y, so empty items are never returned for
	 * an offset inside the list. Offsets before the list give 0, offsets past
	 * it the last item, and an empty index -1.
	 */
	indexAtOffset(y: number): number {
		const n = this.n;
		if (n === 0) return -1;
		if (!(y >= 0)) return 0;
		// Find the largest count of leading items whose total is <= y.
		let pos = 0;
		let sum = 0;
		for (let step = this.top; step > 0; step >>= 1) {
			const next = pos + step;
			if (next > n) continue;
			const candidate = sum + this.tree[next];
			if (candidate <= y) {
				pos = next;
				sum = candidate;
			}
		}
		return pos < n ? pos : n - 1;
	}

	totalHeight(): number {
		return this.prefix(this.n);
	}

	set(index: number, height: number): void {
		this.check(index, this.n - 1);
		const value = clean(height);
		const delta = value - this.values[index];
		if (delta === 0) return;
		this.values[index] = value;
		for (let i = index + 1; i <= this.n; i += i & -i) this.tree[i] += delta;
	}

	/** Insert items before `index` (0 <= index <= size). O(n). */
	insert(index: number, heights: ArrayLike<number>): void {
		this.check(index, this.n);
		const count = heights.length;
		if (count === 0) return;
		this.reserve(this.n + count);
		this.values.copyWithin(index + count, index, this.n);
		for (let i = 0; i < count; i++) this.values[index + i] = clean(heights[i]);
		this.n += count;
		this.rebuild();
	}

	/** Remove up to `count` items starting at `index` (0 <= index <= size). O(n). */
	remove(index: number, count: number): void {
		this.check(index, this.n);
		const removed = Math.min(Math.max(0, Math.floor(count)), this.n - index);
		if (!(removed > 0)) return;
		this.values.copyWithin(index, index + removed, this.n);
		this.n -= removed;
		this.rebuild();
	}

	/** The heights as a plain array (for tests and debugging). */
	toArray(): number[] {
		return Array.from(this.values.subarray(0, this.n));
	}

	private prefix(count: number): number {
		// Sum the same chunks in the same order as indexAtOffset so fractional
		// offsets returned here compare equal at the corresponding boundary.
		if (count === 0) return 0;
		return this.prefix(count - (count & -count)) + this.tree[count];
	}

	/** Linear-time construction of the tree from `values`. */
	private rebuild(): void {
		const { n, tree, values } = this;
		for (let i = 1; i <= n; i++) tree[i] = values[i - 1];
		for (let i = 1; i <= n; i++) {
			const parent = i + (i & -i);
			if (parent <= n) tree[parent] += tree[i];
		}
		this.top = topBit(n);
	}

	private reserve(capacity: number): void {
		if (capacity <= this.values.length) return;
		const values = new Float64Array(Math.max(capacity, this.values.length * 2));
		values.set(this.values.subarray(0, this.n));
		this.values = values;
		this.tree = new Float64Array(values.length + 1);
	}

	private check(index: number, max: number): void {
		if (!Number.isInteger(index) || index < 0 || index > max)
			throw new RangeError(
				`FenwickHeights: index ${index} is outside [0, ${max}]`,
			);
	}
}
