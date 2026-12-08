/**
 * Shared types of the virtual list engine. Nothing here knows about the
 * editor: items are only an index, a key and a height.
 */

/** Stable identity of an item across renders, e.g. a block id. */
export type ItemKey = string | number;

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

/** A height index whose entries can be written by index (FenwickHeights). */
export interface MutableHeightIndex extends HeightIndex {
	set(index: number, height: number): void;
	insert(index: number, heights: ArrayLike<number>): void;
	remove(index: number, count: number): void;
}

/** Half-open range of item indexes: `from <= index < to`. */
export interface IndexRange {
	from: number;
	to: number;
}

/**
 * One piece of the rendered list, in document order. A spacer stands in for
 * the items [from, to) that are not rendered; an items segment is rendered.
 */
export type Segment =
	| { kind: "spacer"; from: number; to: number; height: number }
	| { kind: "items"; from: number; to: number };

/** Where `scrollToIndex` puts an item; "auto" scrolls as little as possible. */
export type ScrollAlign = "start" | "center" | "end" | "auto";

/** A height read from the DOM, reported to the owner of the height index. */
export interface Measurement {
	/** Index of the item at the time of the report. */
	index: number;
	key: ItemKey;
	/** Border-box height in CSS pixels (may be fractional). */
	height: number;
}

/**
 * Access to item keys. With it, anchors and scroll requests follow their item
 * when items are inserted or removed; without it they go by index only.
 */
export interface KeyLookup {
	keyOf?(index: number): ItemKey;
	/** Current index of a key, or -1 when the item is gone. */
	indexOfKey?(key: ItemKey): number;
}
