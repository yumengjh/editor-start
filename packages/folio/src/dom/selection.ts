/**
 * Text-offset based caret helpers for a contenteditable element whose text
 * content (Range#toString) is exactly the block's plain text.
 */

export interface Offsets {
	start: number;
	end: number;
}

function offsetOf(root: HTMLElement, node: Node, offset: number): number {
	const range = document.createRange();
	range.selectNodeContents(root);
	try {
		range.setEnd(node, offset);
	} catch {
		return 0;
	}
	return range.toString().length;
}

export function getOffsets(root: HTMLElement): Offsets | null {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0) return null;
	const range = sel.getRangeAt(0);
	if (
		!root.contains(range.startContainer) ||
		!root.contains(range.endContainer)
	) {
		return null;
	}
	const start = offsetOf(root, range.startContainer, range.startOffset);
	const end = offsetOf(root, range.endContainer, range.endOffset);
	return { start: Math.min(start, end), end: Math.max(start, end) };
}

function pointAt(root: HTMLElement, target: number): [Node, number] {
	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT,
	);
	let pos = 0;
	let last: Text | null = null;
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		const len = node.data.length;
		if (target <= pos + len) return [node, target - pos];
		pos += len;
		last = node;
	}
	if (last) return [last, last.data.length];
	return [root, 0];
}

/** Create a text range without changing the browser selection. */
export function rangeForOffsets(root: HTMLElement, start: number, end = start) {
	const range = root.ownerDocument.createRange();
	const [sn, so] = pointAt(root, start);
	range.setStart(sn, so);
	if (end !== start) {
		const [en, eo] = pointAt(root, end);
		range.setEnd(en, eo);
	} else {
		range.collapse(true);
	}
	return range;
}

/**
 * Anchor and focus offsets of the browser selection inside `root` (unlike
 * `getOffsets`, keeps the direction).
 */
export function getAnchorFocus(
	root: HTMLElement,
): { anchor: number; focus: number } | null {
	const sel = root.ownerDocument.getSelection();
	const { anchorNode, focusNode } = sel ?? {};
	if (!sel || !anchorNode || !focusNode) return null;
	if (!root.contains(anchorNode) || !root.contains(focusNode)) return null;
	return {
		anchor: offsetOf(root, anchorNode, sel.anchorOffset),
		focus: offsetOf(root, focusNode, sel.focusOffset),
	};
}

/** Select from `anchor` to `focus` inside `root`, keeping the direction. */
export function setAnchorFocus(
	root: HTMLElement,
	anchor: number,
	focus: number,
) {
	const sel = root.ownerDocument.getSelection();
	if (!sel) return;
	const [an, ao] = pointAt(root, anchor);
	const [fn, fo] = pointAt(root, focus);
	sel.setBaseAndExtent(an, ao, fn, fo);
}

export function setOffsets(root: HTMLElement, start: number, end = start) {
	const sel = window.getSelection();
	if (!sel) return;
	const range = rangeForOffsets(root, start, end);
	sel.removeAllRanges();
	sel.addRange(range);
}

/** Client rect of the caret (or the selection), with a fallback for empty lines. */
export function caretRect(root?: HTMLElement): DOMRect | null {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0) return null;
	const range = sel.getRangeAt(0).cloneRange();
	const rects = range.getClientRects();
	if (rects.length > 0) return rects[rects.length - 1];
	const rect = range.getBoundingClientRect();
	if (rect.width || rect.height) return rect;
	const host =
		root ??
		(range.startContainer.nodeType === Node.ELEMENT_NODE
			? (range.startContainer as HTMLElement)
			: range.startContainer.parentElement);
	if (!host) return null;
	const box = host.getBoundingClientRect();
	const style = getComputedStyle(host);
	const lh = Number.parseFloat(style.lineHeight) || 24;
	return new DOMRect(
		box.left + Number.parseFloat(style.paddingLeft || "0"),
		box.top + Number.parseFloat(style.paddingTop || "0"),
		1,
		lh,
	);
}

export function lineHeight(el: HTMLElement) {
	return Number.parseFloat(getComputedStyle(el).lineHeight) || 24;
}

/** Client rect of a collapsed caret at text offset `offset` in `root`. */
export function pointRect(root: HTMLElement, offset: number): DOMRect {
	const range = rangeForOffsets(root, offset);
	const rects = range.getClientRects();
	if (rects.length > 0) return rects[rects.length - 1];
	const rect = range.getBoundingClientRect();
	if (rect.width || rect.height) return rect;
	const box = root.getBoundingClientRect();
	const style = getComputedStyle(root);
	return new DOMRect(
		box.left + (Number.parseFloat(style.paddingLeft) || 0),
		box.top + (Number.parseFloat(style.paddingTop) || 0),
		1,
		lineHeight(root),
	);
}

/** Whether text offset `offset` sits on the first visual line of `el`. */
export function offsetOnFirstLine(el: HTMLElement, offset: number): boolean {
	const rect = pointRect(el, offset);
	const box = el.getBoundingClientRect();
	const pad = Number.parseFloat(getComputedStyle(el).paddingTop) || 0;
	return rect.top - (box.top + pad) < lineHeight(el) * 0.6;
}

/** Whether text offset `offset` sits on the last visual line of `el`. */
export function offsetOnLastLine(el: HTMLElement, offset: number): boolean {
	const rect = pointRect(el, offset);
	const box = el.getBoundingClientRect();
	const pad = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
	return box.bottom - pad - rect.bottom < lineHeight(el) * 0.6;
}

/** Whether the caret sits on the first visual line of `el`. */
export function caretOnFirstLine(el: HTMLElement): boolean {
	const rect = caretRect(el);
	if (!rect) return true;
	const box = el.getBoundingClientRect();
	const pad = Number.parseFloat(getComputedStyle(el).paddingTop) || 0;
	return rect.top - (box.top + pad) < lineHeight(el) * 0.6;
}

/** Whether the caret sits on the last visual line of `el`. */
export function caretOnLastLine(el: HTMLElement): boolean {
	const rect = caretRect(el);
	if (!rect) return true;
	const box = el.getBoundingClientRect();
	const pad = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
	return box.bottom - pad - rect.bottom < lineHeight(el) * 0.6;
}

/** Text offset inside `root` closest to the viewport point (x, y). */
export function offsetFromPoint(
	root: HTMLElement,
	x: number,
	y: number,
): number | null {
	const doc = document as Document & {
		caretPositionFromPoint?: (
			x: number,
			y: number,
		) => { offsetNode: Node; offset: number } | null;
		caretRangeFromPoint?: (x: number, y: number) => Range | null;
	};
	let node: Node | null = null;
	let offset = 0;
	if (doc.caretPositionFromPoint) {
		const pos = doc.caretPositionFromPoint(x, y);
		if (pos) {
			node = pos.offsetNode;
			offset = pos.offset;
		}
	} else if (doc.caretRangeFromPoint) {
		const range = doc.caretRangeFromPoint(x, y);
		if (range) {
			node = range.startContainer;
			offset = range.startOffset;
		}
	}
	if (!node || !root.contains(node)) return null;
	return offsetOf(root, node, offset);
}

/** Text offset at x on the first / last line of `el` (no focus change). */
export function offsetAtX(
	el: HTMLElement,
	x: number,
	edge: "top" | "bottom",
): number {
	const box = el.getBoundingClientRect();
	const lh = lineHeight(el);
	const y = edge === "top" ? box.top + lh / 2 + 2 : box.bottom - lh / 2 - 2;
	const offset = offsetFromPoint(el, x, y);
	const len = (el.textContent ?? "").length;
	return offset ?? (edge === "top" ? 0 : len);
}

/** Focus `el` and place the caret at the same x on its first / last line. */
export function placeCaretAtX(
	el: HTMLElement,
	x: number,
	edge: "top" | "bottom",
) {
	const offset = offsetAtX(el, x, edge);
	el.focus({ preventScroll: true });
	setOffsets(el, offset);
}
