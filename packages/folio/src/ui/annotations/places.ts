import type { EditorRange, Place } from "../../annotate";
import {
	getOffsets,
	offsetFromPoint,
	rangeForOffsets,
} from "../../dom/selection";
import { floats } from "../../model/sticker";
import type { Block } from "../../model/types";
import type { EditorStore } from "../../store/store";
import { coveredPart, isTextBlock } from "../selection/model";
import { TEXT_RICH } from "../selection/paint";

/*
 * Between the page and places in the document: what is selected, what is at a
 * point, and where a place is drawn.
 */

const BLOCK = ".fo-blk[data-block-id]";
const CODE = ".fo-code-area-input";
const LINE = ".fo-code-area-layer > .fo-ln";

type Cell = [row: number, col: number];
const cellOf = (td: HTMLElement): Cell => {
	const [row = 0, col = 0] = (td.dataset.cell ?? "").split(":").map(Number);
	return [row, col];
};

/** The block as it is written in: not one that is shown as a proposed change. */
export function blockElement(
	root: HTMLElement,
	id: string,
): HTMLElement | null {
	for (const element of root.querySelectorAll<HTMLElement>(
		`.fo-blk[data-block-id="${CSS.escape(id)}"]`,
	))
		if (!element.closest("[data-review-at]")) return element;
	return null;
}

const codeOf = (block: Block | undefined): string | undefined =>
	typeof block?.props.code === "string" ? block.props.code : undefined;

function placeOfNode(node: Node): { id: string; rich?: HTMLElement } | null {
	const element = node instanceof Element ? node : node.parentElement;
	const id = element?.closest<HTMLElement>(BLOCK)?.dataset.blockId;
	const rich = element?.closest<HTMLElement>("[data-rich]") ?? undefined;
	return id ? { id, rich } : null;
}

/** From the browser's own selection. */
function nativePlaces(store: EditorStore, root: HTMLElement): Place[] {
	const { activeElement } = document;
	if (
		activeElement instanceof HTMLTextAreaElement &&
		activeElement.matches(CODE) &&
		root.contains(activeElement)
	) {
		const { selectionStart: from, selectionEnd: to } = activeElement;
		const id = placeOfNode(activeElement)?.id;
		return id && to > from ? [{ kind: "text", block: id, from, to }] : [];
	}
	const selection = document.getSelection();
	if (!selection?.rangeCount || selection.isCollapsed) return [];
	const range = selection.getRangeAt(0);
	const start = placeOfNode(range.startContainer);
	const end = placeOfNode(range.endContainer);
	if (!start || !end || !root.contains(range.commonAncestorContainer))
		return [];
	const main = (rich?: HTMLElement) => rich?.matches(TEXT_RICH);
	if (start.id === end.id) {
		if (start.rich && start.rich === end.rich && main(start.rich)) {
			const offsets = getOffsets(start.rich);
			return offsets && offsets.end > offsets.start
				? [
						{
							kind: "text",
							block: start.id,
							from: offsets.start,
							to: offsets.end,
						},
					]
				: [];
		}
		const from = start.rich?.closest<HTMLElement>("[data-cell]");
		const to = end.rich?.closest<HTMLElement>("[data-cell]") ?? from;
		return from && to
			? [
					{
						kind: "cells",
						block: start.id,
						from: cellOf(from),
						to: cellOf(to),
					},
				]
			: [{ kind: "block", block: start.id }];
	}
	// Only where nothing can be written does it go on from one to another.
	const first = store.indexOf(start.id);
	const last = store.indexOf(end.id);
	const tail = main(end.rich) && document.createRange();
	if (tail && end.rich) {
		tail.selectNodeContents(end.rich);
		tail.setEnd(range.endContainer, range.endOffset);
	}
	const head = main(start.rich) && document.createRange();
	if (head && start.rich) {
		head.selectNodeContents(start.rich);
		head.setEnd(range.startContainer, range.startOffset);
	}
	return placesBetween(store.state.blocks, {
		startIndex: first,
		endIndex: last,
		start: { blockId: start.id, offset: head ? head.toString().length : 0 },
		end: { blockId: end.id, offset: tail ? tail.toString().length : 0 },
		backward: false,
	});
}

function placesBetween(
	blocks: readonly Block[],
	range: Parameters<typeof coveredPart>[2],
): Place[] {
	const places: Place[] = [];
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!block) continue;
		if (!isTextBlock(block)) {
			places.push({ kind: "block", block: block.id });
			continue;
		}
		const [from, to] = coveredPart(block, i, range);
		if (to > from) places.push({ kind: "text", block: block.id, from, to });
	}
	return places;
}

/** Cells that were selected as cells. */
function selectedCells(root: HTMLElement): Place[] {
	const cells = [...root.querySelectorAll<HTMLElement>("[data-cell].selected")];
	const id = cells[0]?.closest<HTMLElement>(BLOCK)?.dataset.blockId;
	if (!id) return [];
	const all = cells.map(cellOf);
	const rows = all.map(([row]) => row);
	const cols = all.map(([, col]) => col);
	return [
		{
			kind: "cells",
			block: id,
			from: [Math.min(...rows), Math.min(...cols)],
			to: [Math.max(...rows), Math.max(...cols)],
		},
	];
}

/** What is selected, however it was. */
export function readRange(
	store: EditorStore,
	root: HTMLElement | null,
): EditorRange | null {
	if (!root) return null;
	const { selection, blocks } = store.state;
	const text = store.textRange();
	const places: Place[] =
		selection?.kind === "blocks"
			? store.selectedIds().map((block) => ({ kind: "block", block }))
			: text
				? placesBetween(blocks, text)
				: selectedCells(root);
	const found = places.length ? places : nativePlaces(store, root);
	if (!found.length) return null;
	return { places: found, rect: rectOfPlaces(store, root, found) };
}

/** The document's part of the page, without what floats over it. */
const listOf = (root: HTMLElement) =>
	root.querySelector<HTMLElement>(".fo-blocks");

/** What is at a point of the window: beside a block it is that block. */
export function readPlace(
	store: EditorStore,
	root: HTMLElement | null,
	x: number,
	y: number,
): Place | null {
	const list = root && listOf(root);
	if (!list) return null;
	const target = document.elementFromPoint(x, y);
	const element =
		target?.closest<HTMLElement>(BLOCK) ??
		[...list.querySelectorAll<HTMLElement>(BLOCK)].find((each) => {
			const { top, bottom, height } = each.getBoundingClientRect();
			return height > 0 && y >= top && y <= bottom;
		});
	const id = element?.dataset.blockId;
	if (!element || !id || !list.contains(element)) return null;
	const whole: Place = { kind: "block", block: id };
	const td = target?.closest<HTMLElement>("[data-cell]");
	if (td) {
		const cell = cellOf(td);
		return { kind: "cells", block: id, from: cell, to: cell };
	}
	const block = store.get(id);
	const code = codeOf(block);
	if (code !== undefined) {
		let from = 0;
		for (const line of element.querySelectorAll<HTMLElement>(LINE)) {
			const { top, bottom } = line.getBoundingClientRect();
			const next = code.indexOf("\n", from);
			const to = next < 0 ? code.length : next;
			if (y >= top && y < bottom) return { kind: "text", block: id, from, to };
			from = to + 1;
		}
		return whole;
	}
	const rich = element.querySelector<HTMLElement>(`:scope > ${TEXT_RICH}`);
	if (!rich || !isTextBlock(block)) return whole;
	const box = rich.getBoundingClientRect();
	const at =
		offsetFromPoint(
			rich,
			Math.max(box.left + 1, Math.min(x, box.right - 1)),
			Math.max(box.top + 1, Math.min(y, box.bottom - 1)),
		) ?? 0;
	return { kind: "text", block: id, from: at, to: at };
}

/** How a place is drawn: over words, or as a frame around something whole. */
export interface Drawn {
	ranges: Range[];
	frames: Element[];
}

const contents = (element: Element) => {
	const range = document.createRange();
	range.selectNodeContents(element);
	return range;
};

/** Null while it is not on the page: a long document is drawn in parts. */
/** From the first letter to the last: what they are in may be wider. */
function lettersOf(element: HTMLElement): Range {
	const range = contents(element);
	const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const first = texts.nextNode();
	let last = first;
	for (let next = first; next; next = texts.nextNode()) last = next;
	if (first) range.setStart(first, 0);
	if (last) range.setEnd(last, last.textContent?.length ?? 0);
	return range;
}

export function drawnAt(
	store: EditorStore,
	root: HTMLElement,
	place: Place,
): Drawn | null {
	const element = blockElement(root, place.block);
	if (!element) return null;
	const ranges: Range[] = [];
	const frames: Element[] = [];
	if (place.kind === "cells") {
		for (const td of element.querySelectorAll<HTMLElement>("[data-cell]")) {
			const [row, col] = cellOf(td);
			if (
				row < place.from[0] ||
				row > place.to[0] ||
				col < place.from[1] ||
				col > place.to[1]
			)
				continue;
			if (td.textContent) ranges.push(lettersOf(td));
			else frames.push(td);
		}
		return { ranges, frames };
	}
	const block = store.get(place.block);
	const code = codeOf(block);
	if (place.kind === "text" && code !== undefined) {
		let at = 0;
		const texts = code.split("\n");
		element.querySelectorAll<HTMLElement>(LINE).forEach((line, i) => {
			const { length } = texts[i] ?? "";
			const from = Math.max(0, place.from - at);
			const to = Math.min(length, place.to - at);
			at += length + 1;
			if (to > from) ranges.push(rangeForOffsets(line, from, to));
		});
		return { ranges, frames };
	}
	const rich = element.querySelector<HTMLElement>(`:scope > ${TEXT_RICH}`);
	if (rich && isTextBlock(block) && rich.textContent) {
		const { length } = rich.textContent;
		const [from, to] =
			place.kind === "text" ? [place.from, place.to] : [0, length];
		if (Math.min(to, length) > from)
			ranges.push(rangeForOffsets(rich, from, Math.min(to, length)));
		else frames.push(rich);
		return { ranges, frames };
	}
	// Over the text its block has no height.
	const sticker = floats(block) && element.querySelector(".fo-sticker-box");
	if (sticker) return { ranges, frames: [sticker] };
	const body = element.querySelector(":scope > .fo-blk-body") ?? element;
	const inner = body.firstElementChild ?? body;
	return { ranges, frames: [inner] };
}

/** The first line of it, and all of it. */
export function boxesOf({ ranges, frames }: Drawn): {
	first: DOMRect;
	all: DOMRect;
} | null {
	const rects = [
		...ranges.flatMap((range) => [...range.getClientRects()]),
		...frames.map((frame) => frame.getBoundingClientRect()),
	].filter(({ width, height }) => width || height);
	const [start] = rects;
	if (!start) return null;
	// Bold words in it are rectangles of their own.
	const line = rects.filter((each) => {
		const middle = each.top + each.height / 2;
		return middle > start.top && middle < start.bottom;
	});
	const first = around(line.length ? line : [start]);
	return { first, all: around(rects) };
}

function around(rects: readonly DOMRect[]): DOMRect {
	const left = Math.min(...rects.map((each) => each.left));
	const top = Math.min(...rects.map((each) => each.top));
	const right = Math.max(...rects.map((each) => each.right));
	const bottom = Math.max(...rects.map((each) => each.bottom));
	return new DOMRect(left, top, right - left, bottom - top);
}

function rectOfPlaces(
	store: EditorStore,
	root: HTMLElement,
	places: readonly Place[],
): DOMRect | null {
	const drawn: Drawn = { ranges: [], frames: [] };
	for (const place of places) {
		const each = drawnAt(store, root, place);
		drawn.ranges.push(...(each?.ranges ?? []));
		drawn.frames.push(...(each?.frames ?? []));
	}
	return boxesOf(drawn)?.all ?? null;
}
