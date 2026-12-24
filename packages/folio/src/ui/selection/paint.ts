/**
 * Draws the cross-block text selection. With the CSS Custom Highlight API,
 * one DOM Range per mounted block in the range, registered under the shared
 * highlight name (each editor adds and removes only its own ranges); without
 * it, rectangles from `Range.getClientRects()` in an overlay. Blocks that are
 * not mounted need no drawing: they are painted when they mount.
 */
import { rangeForOffsets } from "../../dom/selection";
import { lengthOf } from "../../model/inline";
import type { Block } from "../../model/types";
import type { OrderedTextRange } from "../../store/selection";
import { coveredPart, isTextBlock } from "./model";

export const HIGHLIGHT_NAME = "fo-selection";
/** Marks a block covered whole: non-text blocks, and empty text lines. */
export const SELECTED_ATTR = "data-text-selected";
/** The main editable of a text block (not table cells or captions). */
export const TEXT_RICH = ".fo-blk-body > .fo-tb > [data-rich]";

type View = Window & typeof globalThis;

export function supportsHighlight(view: View | null): boolean {
	return Boolean(
		view?.CSS &&
			"highlights" in view.CSS &&
			typeof view.Highlight === "function",
	);
}

/** Show a range as selected while the focus is elsewhere; returns what takes it away. */
export function paintRange(range: Range): (() => void) | undefined {
	const view = range.startContainer.ownerDocument?.defaultView as View | null;
	if (!view || !supportsHighlight(view)) return;
	const registry = view.CSS.highlights;
	const highlight = registry.get(HIGHLIGHT_NAME) ?? new view.Highlight();
	highlight.add(range);
	registry.set(HIGHLIGHT_NAME, highlight);
	return () => {
		highlight.delete(range);
		if (!highlight.size && registry.get(HIGHLIGHT_NAME) === highlight)
			registry.delete(HIGHLIGHT_NAME);
	};
}

export interface PaintSource {
	blocks: readonly Block[];
	range: OrderedTextRange | null;
	indexOf(id: string): number;
}

export class SelectionPainter {
	private ranges: Range[] = [];
	private marked: Element[] = [];
	/** Text of each painted range, in document order (tests and debugging). */
	painted: string[] = [];

	constructor(
		private root: HTMLElement,
		private overlay: () => HTMLElement | null,
	) {}

	private get view(): View | null {
		return this.root.ownerDocument.defaultView as View | null;
	}

	clear() {
		const registry = this.view?.CSS?.highlights;
		const highlight = registry?.get(HIGHLIGHT_NAME);
		if (highlight) {
			for (const range of this.ranges) highlight.delete(range);
			if (highlight.size === 0) registry?.delete(HIGHLIGHT_NAME);
		}
		this.ranges = [];
		for (const element of this.marked) element.removeAttribute(SELECTED_ATTR);
		this.marked = [];
		this.painted = [];
		this.overlay()?.replaceChildren();
	}

	paint(source: PaintSource) {
		this.clear();
		const { range, blocks } = source;
		if (!range) return;
		const mounted: Array<{ index: number; element: HTMLElement }> = [];
		for (const element of this.root.querySelectorAll<HTMLElement>(
			".fo-blk[data-block-id]",
		)) {
			const index = source.indexOf(element.dataset.blockId ?? "");
			if (index < range.startIndex || index > range.endIndex) continue;
			mounted.push({ index, element });
		}
		mounted.sort((a, b) => a.index - b.index);
		const doc = this.root.ownerDocument;
		for (const { index, element } of mounted) {
			const block = blocks[index];
			if (!isTextBlock(block)) {
				this.mark(element);
				continue;
			}
			const rich = element.querySelector<HTMLElement>(`:scope > ${TEXT_RICH}`);
			if (!rich) continue;
			const [from, to] = coveredPart(block, index, range);
			const length = lengthOf(block.content);
			if (length === 0) {
				if (index > range.startIndex && index < range.endIndex)
					this.mark(element);
				continue;
			}
			if (to <= from) continue;
			const domRange = rangeForOffsets(rich, from, to);
			this.ranges.push(domRange);
			this.painted.push(domRange.toString());
		}
		const view = this.view;
		const overlay = this.overlay();
		if (view && supportsHighlight(view)) {
			const registry = view.CSS.highlights;
			const highlight = registry.get(HIGHLIGHT_NAME) ?? new view.Highlight();
			for (const r of this.ranges) highlight.add(r);
			if (this.ranges.length) registry.set(HIGHLIGHT_NAME, highlight);
		} else if (overlay) {
			const base = overlay.getBoundingClientRect();
			const frag = doc.createDocumentFragment();
			for (const r of this.ranges) {
				for (const rect of r.getClientRects()) {
					if (!rect.width) continue;
					const div = doc.createElement("div");
					div.style.cssText = `left:${rect.left - base.left}px;top:${rect.top - base.top}px;width:${rect.width}px;height:${rect.height}px`;
					frag.append(div);
				}
			}
			overlay.append(frag);
		}
	}

	private mark(element: HTMLElement) {
		element.setAttribute(SELECTED_ATTR, "");
		this.marked.push(element);
	}
}
