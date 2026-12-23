import { NO_ROOM, type ScrollRoom } from "../../dom/scrollRoom";
import type { HeightIndex, IndexRange, Segment } from "./types";

/**
 * Pure windowing: which items to render for a scroll position, and the
 * spacers that stand in for the rest. All offsets are list-relative: 0 is the
 * top of the first item.
 */

/** How much of the overscan may scroll into view before the window moves. */
const DEFAULT_SLACK = 0.5;

/** Offset of item `index`, accepting `index === size` (the total height). */
export function offsetAt(heights: HeightIndex, index: number): number {
	if (index <= 0) return 0;
	if (index >= heights.size) return heights.totalHeight();
	return heights.offsetOf(index);
}

export function sameRange(a: IndexRange, b: IndexRange): boolean {
	return a.from === b.from && a.to === b.to;
}

/** Clamp a range to [0, size]; an inverted range becomes empty. */
export function clampRange(range: IndexRange, size: number): IndexRange {
	const from = Math.min(Math.max(0, range.from), size);
	return { from, to: Math.min(Math.max(from, range.to), size) };
}

/** Whether `outer` holds every index of `inner` (positions count for empty ranges). */
function contains(outer: IndexRange, inner: IndexRange): boolean {
	return outer.from <= inner.from && inner.to <= outer.to;
}

/**
 * Items that intersect the band [top, bottom) of list offsets. When the band
 * misses the list the range is empty and sits at the nearer end.
 */
export function rangeForOffsets(
	heights: HeightIndex,
	top: number,
	bottom: number,
): IndexRange {
	const size = heights.size;
	if (size === 0 || bottom <= 0) return { from: 0, to: 0 };
	const total = heights.totalHeight();
	if (top >= total) return { from: size, to: size };
	if (!(total > 0)) return { from: 0, to: 0 };
	const from = heights.indexAtOffset(Math.max(0, top));
	if (!(bottom > top)) return { from, to: from };

	const end = Math.min(bottom, total);
	const last = heights.indexAtOffset(end);
	if (offsetAt(heights, last) < end) return { from, to: last + 1 };
	if (offsetAt(heights, last - 1) < end) return { from, to: last };

	// Equal offsets mean zero-height items share the boundary. Find the
	// first such index so none at the exclusive end are rendered.
	let low = from;
	let high = last;
	while (low < high) {
		const mid = low + Math.floor((high - low) / 2);
		if (offsetAt(heights, mid) < end) low = mid + 1;
		else high = mid;
	}
	return { from, to: low };
}

/** Items that intersect the viewport. */
export function visibleRange(
	heights: HeightIndex,
	viewTop: number,
	viewHeight: number,
): IndexRange {
	return rangeForOffsets(heights, viewTop, viewTop + Math.max(0, viewHeight));
}

export interface WindowInput {
	heights: HeightIndex;
	/** List-relative offset of the viewport top; negative when the list starts below it. */
	viewTop: number;
	viewHeight: number;
	/** Extra pixels rendered above the viewport. */
	overscanBefore?: number;
	/** Extra pixels rendered below the viewport. */
	overscanAfter?: number;
	/**
	 * The range rendered now. It is kept while it still covers the viewport
	 * plus `slack` of the overscan on each side (and is not much larger than
	 * needed), so small scrolls don't re-render the list.
	 */
	previous?: IndexRange | null;
	/** Fraction of the overscan that must stay covered, 0..1. Default 0.5. */
	slack?: number;
}

/**
 * The core range of items to render: the viewport plus overscan. Pinned items
 * are added separately by `buildSegments`.
 */
export function computeRange(input: WindowInput): IndexRange {
	const { heights, viewTop } = input;
	const viewBottom = viewTop + Math.max(0, input.viewHeight);
	const before = Math.max(0, input.overscanBefore ?? 0);
	const after = Math.max(0, input.overscanAfter ?? 0);
	const band = (above: number, below: number) =>
		rangeForOffsets(heights, viewTop - above, viewBottom + below);
	if (input.previous) {
		const previous = clampRange(input.previous, heights.size);
		const slack = Math.min(Math.max(input.slack ?? DEFAULT_SLACK, 0), 1);
		const inner = band(before * slack, after * slack);
		// Bound the DOM: a kept range may span at most about three windows.
		const extra = viewBottom - viewTop + before + after;
		const outer = band(before + extra, after + extra);
		if (contains(previous, inner) && contains(outer, previous)) return previous;
	}
	return band(before, after);
}

/**
 * Sorted, distinct pinned indexes inside [0, size) that `range` does not
 * already render.
 */
export function pinnedOutside(
	pinned: readonly number[],
	size: number,
	range: IndexRange,
): number[] {
	const out: number[] = [];
	for (const index of pinned) {
		if (!Number.isInteger(index) || index < 0 || index >= size) continue;
		if (index >= range.from && index < range.to) continue;
		out.push(index);
	}
	out.sort((a, b) => a - b);
	return out.filter((index, i) => i === 0 || out[i - 1] !== index);
}

/**
 * Turn the rendered range and the pinned indexes into document-order
 * segments. Pinned items render at their real positions, splitting the
 * spacers around them; neighbouring items merge into one segment. Spacers
 * cover every item that is not rendered, so the segments always span
 * [0, size).
 */
export function buildSegments(
	heights: HeightIndex,
	range: IndexRange,
	pinned: readonly number[] = [],
): Segment[] {
	const size = heights.size;
	if (size === 0) return [];
	const core = clampRange(range, size);
	const runs: IndexRange[] = [];
	const add = (from: number, to: number) => {
		const last = runs[runs.length - 1];
		if (last && from <= last.to) last.to = Math.max(last.to, to);
		else runs.push({ from, to });
	};
	let coreAdded = core.from === core.to;
	for (const index of pinnedOutside(pinned, size, core)) {
		if (!coreAdded && index >= core.to) {
			add(core.from, core.to);
			coreAdded = true;
		}
		add(index, index + 1);
	}
	if (!coreAdded) add(core.from, core.to);

	const segments: Segment[] = [];
	let cursor = 0;
	for (const run of runs) {
		if (run.from > cursor) segments.push(spacer(heights, cursor, run.from));
		segments.push({ kind: "items", from: run.from, to: run.to });
		cursor = run.to;
	}
	if (cursor < size) segments.push(spacer(heights, cursor, size));
	return segments;
}

function spacer(heights: HeightIndex, from: number, to: number): Segment {
	const height = Math.max(0, offsetAt(heights, to) - offsetAt(heights, from));
	return { kind: "spacer", from, to, height };
}

/** Range and segments in one call. */
export function computeWindow(
	input: WindowInput & { pinned?: readonly number[] },
): { range: IndexRange; segments: Segment[] } {
	const range = computeRange(input);
	return { range, segments: buildSegments(input.heights, range, input.pinned) };
}

export function sameSegments(
	a: readonly Segment[],
	b: readonly Segment[],
): boolean {
	if (a.length !== b.length) return false;
	return a.every((s, i) => {
		const t = b[i];
		if (s.kind !== t.kind || s.from !== t.from || s.to !== t.to) return false;
		return s.kind === "items" || (t.kind === "spacer" && s.height === t.height);
	});
}

/** A concrete alignment for `alignOffset`. */
export type Edge = "start" | "center" | "end";

/**
 * The nearest alignment that reveals an item. A tall item that already
 * spans the viewport and an item already fully visible both stay put.
 */
export function resolveAlign(
	heights: HeightIndex,
	index: number,
	viewTop: number,
	viewHeight: number,
	room: ScrollRoom = NO_ROOM,
): "start" | "end" | null {
	const top = offsetAt(heights, index);
	const height = heights.heightOf(index);
	const above = top - room.top < viewTop;
	const below = top + height + room.bottom > viewTop + viewHeight;
	if (above === below) return null;
	const tall = height + room.top + room.bottom > viewHeight;
	return above === tall ? "end" : "start";
}

/** The list-relative viewport top that shows item `index` at `edge`. */
export function alignOffset(
	heights: HeightIndex,
	index: number,
	edge: Edge,
	viewHeight: number,
	room: ScrollRoom = NO_ROOM,
): number {
	const top = offsetAt(heights, index);
	const height = heights.heightOf(index);
	if (edge === "start") return top - room.top;
	if (edge === "end") return top + height + room.bottom - viewHeight;
	return top + height / 2 - (room.top + viewHeight - room.bottom) / 2;
}
