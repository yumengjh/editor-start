import type { BlockTree } from "../core/blockTree";

function rowBounds(list: HTMLElement, index: number): DOMRect | undefined {
	if (list.classList.contains("fo-blocks-virtual")) return undefined;
	return list.children[index]?.getBoundingClientRect();
}

/** Offset in a scroll container's content coordinates. */
export function relativeTop(element: Element, scroller: HTMLElement): number {
	return (
		element.getBoundingClientRect().top -
		scroller.getBoundingClientRect().top +
		scroller.scrollTop
	);
}

/** Offsets and heights of mounted rows or their virtual equivalents. */
export function blockOffset(
	list: HTMLElement,
	tree: BlockTree,
	index: number,
): number {
	const bounds = rowBounds(list, index);
	return bounds
		? bounds.top - list.getBoundingClientRect().top
		: tree.offsetOf(index);
}

export function blockHeight(
	list: HTMLElement,
	tree: BlockTree,
	index: number,
): number {
	return rowBounds(list, index)?.height ?? tree.heightOf(index);
}

export function blockIndexAtOffset(
	list: HTMLElement,
	tree: BlockTree,
	offset: number,
): number {
	if (list.classList.contains("fo-blocks-virtual"))
		return tree.indexAtOffset(offset);
	const top = list.getBoundingClientRect().top;
	let lo = 0;
	let hi = list.children.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (list.children[mid].getBoundingClientRect().bottom - top <= offset)
			lo = mid + 1;
		else hi = mid;
	}
	return hi < 0 ? -1 : lo;
}
