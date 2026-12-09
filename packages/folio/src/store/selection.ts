/**
 * Editor-managed selections. A selection inside one block is the browser's
 * own and is not stored; the store keeps only what the browser cannot hold:
 * a text range across blocks, and block selections. Both are stored by
 * their two ends, so selecting every block of a huge document costs the
 * same as selecting one.
 */

/** A position in a block's text: block id + text offset. */
export interface TextPoint {
	blockId: string;
	/** Text offset in the block's content; 0 for blocks without text. */
	offset: number;
}

/**
 * Character range across blocks. `anchor` is where the selection started,
 * `focus` the end that moves; either may come first. Blocks without text
 * (images, tables, code…) touched by the range are selected whole.
 */
export interface TextSelection {
	kind: "text";
	anchor: TextPoint;
	focus: TextPoint;
}

/** Every block from `anchor` to `focus`, inclusive, in document order. */
export interface BlockSelection {
	kind: "blocks";
	anchor: string;
	focus: string;
}

export type EditorSelection = TextSelection | BlockSelection;

/** A text selection resolved to document order. */
export interface OrderedTextRange {
	start: TextPoint;
	end: TextPoint;
	startIndex: number;
	endIndex: number;
	/** Whether the anchor is the end point (selected backwards). */
	backward: boolean;
}

export function samePoint(a: TextPoint, b: TextPoint) {
	return a.blockId === b.blockId && a.offset === b.offset;
}

export function sameSelection(
	a: EditorSelection | null,
	b: EditorSelection | null,
): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === "blocks" && b.kind === "blocks")
		return a.anchor === b.anchor && a.focus === b.focus;
	if (a.kind === "text" && b.kind === "text")
		return samePoint(a.anchor, b.anchor) && samePoint(a.focus, b.focus);
	return false;
}
