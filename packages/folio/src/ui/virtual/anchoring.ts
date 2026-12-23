import { NO_ROOM, type ScrollRoom } from "../../dom/scrollRoom";
import type { HeightIndex, ItemKey, KeyLookup, ScrollAlign } from "./types";
import { alignOffset, type Edge, offsetAt, resolveAlign } from "./windowing";

/**
 * Manual scroll anchoring keeps a row at the same screen position as heights
 * and items change. The anchor is normally the viewport's first row. After
 * an explicit jump it is the target until the viewport is scrolled again.
 *
 * All offsets are list-relative (0 is the top of the first item); add the
 * list's offset inside the scroll content to get a scrollTop.
 */

/** Fallback for an anchor whose item was removed. */
export interface AnchorFallback {
	key: ItemKey;
	/** Offset of this item's top minus the anchor item's top, at capture time. */
	delta: number;
}

export interface Anchor {
	/** Index of the anchor item when captured. */
	index: number;
	/**
	 * Distance from the anchor item's top down to the viewport top, px.
	 * Negative when the list starts below the viewport top.
	 */
	offset: number;
	/** Key of the anchor item, when keys are available. */
	key?: ItemKey;
	/**
	 * Neighbours to fall back on, nearest first by index, with the item after
	 * the anchor preferred when both neighbours are the same distance away.
	 */
	fallbacks: readonly AnchorFallback[];
}

/** Neighbours remembered on each side of an anchor. */
const NEIGHBOURS = 8;
/** Corrections smaller than this are not written (sub-pixel noise). */
const MIN_CORRECTION = 1;
/** A scroll event this close to our own last write is our own echo. */
const ECHO = 0.5;

function isItemIndex(index: number, size: number): boolean {
	return Number.isInteger(index) && index >= 0 && index < size;
}

/** Anchor a specific item, whatever its position relative to the viewport. */
export function anchorItem(
	heights: HeightIndex,
	index: number,
	viewTop: number,
	keys: KeyLookup = {},
	neighbours = NEIGHBOURS,
): Anchor {
	const top = offsetAt(heights, index);
	const offset = viewTop - top;
	if (!keys.keyOf) return { index, offset, fallbacks: [] };
	const fallbacks: AnchorFallback[] = [];
	const size = heights.size;
	for (let d = 1; d <= neighbours; d++) {
		const next = index + d;
		const prev = index - d;
		if (next >= size && prev < 0) break;
		if (next < size) {
			fallbacks.push({
				key: keys.keyOf(next),
				delta: offsetAt(heights, next) - top,
			});
		}
		if (prev >= 0) {
			fallbacks.push({
				key: keys.keyOf(prev),
				delta: offsetAt(heights, prev) - top,
			});
		}
	}
	return { index, offset, key: keys.keyOf(index), fallbacks };
}

/**
 * Capture the anchor for a viewport whose top is at list offset `viewTop`:
 * the item containing it (the first item when the list starts lower down).
 * Null for an empty list.
 */
export function captureAnchor(
	heights: HeightIndex,
	viewTop: number,
	keys: KeyLookup = {},
	neighbours = NEIGHBOURS,
): Anchor | null {
	if (heights.size === 0) return null;
	const index = viewTop < 0 ? 0 : heights.indexAtOffset(viewTop);
	return anchorItem(heights, index, viewTop, keys, neighbours);
}

/**
 * The viewport top (list offset) that puts the anchor back where it was on
 * screen, given the heights as they are now.
 *
 * With `keys.indexOfKey` the anchor follows its item through insertions and
 * removals; when the item is gone the nearest surviving neighbour keeps its
 * place instead, and when none survives the item now at the anchor's index
 * takes over. Without keys the anchor goes by index (fine when only heights
 * changed).
 */
export function resolveAnchor(
	heights: HeightIndex,
	anchor: Anchor,
	keys: KeyLookup = {},
): number {
	const size = heights.size;
	if (size === 0) return Math.min(anchor.offset, 0);
	if (anchor.key !== undefined && keys.indexOfKey) {
		const index = keys.indexOfKey(anchor.key);
		if (isItemIndex(index, size))
			return offsetAt(heights, index) + anchor.offset;
		for (const fallback of anchor.fallbacks) {
			const at = keys.indexOfKey(fallback.key);
			if (isItemIndex(at, size))
				return offsetAt(heights, at) - fallback.delta + anchor.offset;
		}
		const at = Math.min(Math.max(anchor.index, 0), size - 1);
		return (
			offsetAt(heights, at) + Math.min(anchor.offset, heights.heightOf(at))
		);
	}
	const at = Math.min(Math.max(anchor.index, 0), size - 1);
	return offsetAt(heights, at) + anchor.offset;
}

/** What the tracker reads: the heights and, optionally, item keys. */
export interface ScrollModel extends KeyLookup {
	heights: HeightIndex;
}

interface ScrollRequest {
	index: number;
	key?: ItemKey;
	/** The alignment in use; "auto" is resolved on the first pass. */
	edge: Edge | null;
	room: ScrollRoom;
	attempts: number;
}

/**
 * Keeps the viewport steady across height and item changes, and drives
 * `scrollToIndex` until the target settles. It only deals in numbers, so the
 * DOM side reads scroll positions and applies writes:
 *
 * - `observe` on every scroll event (our own writes are recognised);
 * - `sync` after the heights or items changed, before the browser paints;
 * - `scrollTo` to bring an item into view.
 *
 * The anchor stays the "desired" position: when a correction is rounded by
 * the browser, the next one still aims at the exact spot, so rounding never
 * accumulates. When the browser clamps a write (the top or bottom of the
 * scroll range), the anchor moves to where the viewport really is.
 */
export class AnchorTracker {
	private anchor: Anchor | null = null;
	/** The scroll position the anchor was captured at (or last written). */
	private baseline: number | null = null;
	private request: ScrollRequest | null = null;
	private retainedKey: ItemKey | undefined;
	private readonly maxAttempts: number;

	constructor(options: { maxAttempts?: number } = {}) {
		this.maxAttempts = Math.max(1, options.maxAttempts ?? 8);
	}

	/** The current anchor (read-only; for debugging and tests). */
	get current(): Anchor | null {
		return this.anchor;
	}

	/** Whether a `scrollTo` request is still being settled. */
	get scrolling(): boolean {
		return this.request !== null;
	}

	/**
	 * The viewport moved. A position that matches our last write is our own
	 * scroll echoing back and changes nothing; anything else is the user (or
	 * other code) scrolling: the anchor is re-captured there and a pending
	 * `scrollTo` is dropped.
	 */
	observe(scrollTop: number, listTop: number, model: ScrollModel): void {
		const moved =
			this.baseline !== null && Math.abs(scrollTop - this.baseline) >= ECHO;
		if (!moved && this.anchor) return;
		if (moved) {
			this.request = null;
			this.retainedKey = undefined;
		}
		this.capture(scrollTop, scrollTop, listTop, model);
	}

	/**
	 * Bring item `index` into view, clear of `room`; `sync` re-aligns it until it
	 * is stable.
	 */
	scrollTo(
		index: number,
		align: ScrollAlign,
		model: ScrollModel,
		room: ScrollRoom = NO_ROOM,
	): void {
		this.retainedKey = undefined;
		if (!isItemIndex(index, model.heights.size)) {
			this.request = null;
			return;
		}
		this.request = {
			index,
			key: model.keyOf?.(index),
			edge: align === "auto" ? null : align,
			room,
			attempts: 0,
		};
	}

	/** Keep the aligned row's screen offset through subsequent height changes. */
	finishScroll(
		key: ItemKey,
		scrollTop: number,
		listTop: number,
		model: ScrollModel,
		rowOffset: number,
	): void {
		this.request = null;
		this.retainedKey = key;
		this.capture(scrollTop, scrollTop, listTop, model);
		// A row can move before its ResizeObserver update reaches the index.
		if (this.anchor?.key === key) this.anchor.offset = rowOffset;
	}

	/** Forget everything (e.g. the list was re-bound to another scroller). */
	reset(): void {
		this.anchor = null;
		this.baseline = null;
		this.request = null;
		this.retainedKey = undefined;
	}

	/**
	 * Re-align after heights or items changed: computes where the scroll
	 * position should be, calls `write` when that differs from `scrollTop` by
	 * a pixel or more, and records the outcome. `write` returns the position
	 * the scroller actually ended at. Returns whether it wrote.
	 */
	sync(
		scrollTop: number,
		listTop: number,
		viewHeight: number,
		model: ScrollModel,
		write: (scrollTop: number) => number,
	): boolean {
		if (
			this.retainedKey !== undefined &&
			this.baseline !== null &&
			Math.abs(scrollTop - this.baseline) >= ECHO
		) {
			// Release the target even when the scroll event has yet to arrive.
			this.retainedKey = undefined;
		}
		const desired = this.target(scrollTop, listTop, viewHeight, model);
		if (desired === null) {
			this.capture(scrollTop, scrollTop, listTop, model);
			return false;
		}
		const wrote = Math.abs(desired - scrollTop) >= MIN_CORRECTION;
		const actual = wrote ? write(desired) : scrollTop;
		const request = this.request;
		if (request) {
			request.attempts++;
			// Settled once a pass needs no write; give up after a few passes.
			if (!wrote || request.attempts >= this.maxAttempts) this.request = null;
		}
		const clamped = Math.abs(actual - desired) >= MIN_CORRECTION;
		this.capture(clamped ? actual : desired, actual, listTop, model);
		return wrote;
	}

	/** Where the scroll position should be now; null when nothing is known yet. */
	private target(
		scrollTop: number,
		listTop: number,
		viewHeight: number,
		model: ScrollModel,
	): number | null {
		const request = this.request;
		if (request) {
			const aligned = this.requestTarget(
				request,
				scrollTop - listTop,
				viewHeight,
				model,
			);
			if (aligned !== null) return aligned + listTop;
		}
		const anchor = this.anchor;
		if (!anchor) return null;
		// The user may have scrolled since the anchor was taken without the
		// scroll event having arrived yet: that motion is kept.
		const moved = scrollTop - (this.baseline ?? scrollTop);
		const current = moved
			? { ...anchor, offset: anchor.offset + moved }
			: anchor;
		return resolveAnchor(model.heights, current, model) + listTop;
	}

	private requestTarget(
		request: ScrollRequest,
		viewTop: number,
		viewHeight: number,
		model: ScrollModel,
	): number | null {
		const { heights } = model;
		const found =
			request.key !== undefined && model.indexOfKey
				? model.indexOfKey(request.key)
				: request.index;
		if (!isItemIndex(found, heights.size)) {
			this.request = null;
			return null;
		}
		request.index = found;
		if (!request.edge) {
			request.edge = resolveAlign(
				heights,
				found,
				viewTop,
				viewHeight,
				request.room,
			);
			if (!request.edge) {
				// An already visible target leaves the current viewport in place.
				this.request = null;
				return viewTop;
			}
		}
		return alignOffset(heights, found, request.edge, viewHeight, request.room);
	}

	private capture(
		viewScrollTop: number,
		actual: number,
		listTop: number,
		model: ScrollModel,
	): void {
		const viewTop = viewScrollTop - listTop;
		const index =
			this.retainedKey === undefined
				? -1
				: (model.indexOfKey?.(this.retainedKey) ?? -1);
		if (isItemIndex(index, model.heights.size)) {
			this.anchor = anchorItem(model.heights, index, viewTop, model);
		} else {
			this.retainedKey = undefined;
			this.anchor = captureAnchor(model.heights, viewTop, model);
		}
		this.baseline = actual;
	}
}
