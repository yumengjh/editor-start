export const SCROLLER_SELECTOR = "[data-scroller]";
export const MOUNTED_BLOCKS = ":scope > .fo-blk, :scope > ul > li > .fo-blk";

/** On the scroller, as `data-zoomed`: how much larger the page is drawn. */
export const ZOOMED = "zoomed";
export const zoomOf = (list: HTMLElement) =>
	Number(list.closest<HTMLElement>("[data-zoomed]")?.dataset[ZOOMED]) || 1;

export function blockIdAtNode(root: HTMLElement, node: Node | null) {
	const element = node instanceof Element ? node : node?.parentElement;
	// What a proposed change draws is at a block of the document.
	const row = element?.closest<HTMLElement>("[data-review-at]");
	if (row && root.contains(row)) return row.dataset.reviewAt ?? null;
	const block = element?.closest<HTMLElement>(".fo-blk[data-block-id]");
	return block && root.contains(block) ? (block.dataset.blockId ?? null) : null;
}

export function scrollport(scroller: HTMLElement) {
	const top = scroller.getBoundingClientRect().top + scroller.clientTop;
	return { top, bottom: top + scroller.clientHeight };
}

/** Keep dragging even when the pointer is held still at the scrollport edge. */
export function scrollAtEdge(scroller: HTMLElement | null, y: number) {
	if (!scroller) return false;
	const { top, bottom } = scrollport(scroller);
	const edge = Math.min(48, scroller.clientHeight / 2);
	const distance =
		y < top + edge ? y - top - edge : Math.max(0, y - bottom + edge);
	if (Math.abs(distance) < 1) return false;
	const step =
		Math.sign(distance) * Math.min(48, Math.ceil(Math.abs(distance) / 4));
	const before = scroller.scrollTop;
	scroller.scrollTop += step;
	return scroller.scrollTop !== before;
}
