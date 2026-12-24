import { useLayoutEffect, useRef } from "react";
import {
	blockHeight,
	blockIndexAtOffset,
	blockOffset,
	relativeTop,
} from "../dom/blockGeometry";
import { scrollRoom } from "../dom/scrollRoom";
import type { EditorStore } from "../store/store";
import { useStore } from "./context";
import type { SourceGeometry } from "./source/types";

/**
 * Where one is in the document, the same for every view: the block at the top,
 * and how far into it. `null` is the very beginning.
 */
export type Place = { index: number; part: number } | null;

const places = new WeakMap<EditorStore, Place>();

/** A view opens where the one before it was, and hands its own place on. */
export function useKeptPlace(read: () => Place, show: (place: Place) => void) {
	const store = useStore();
	const latest = useRef({ read, show });
	latest.current = { read, show };
	useLayoutEffect(() => {
		const place = places.get(store);
		if (place) latest.current.show(place);
		return () => {
			places.set(store, latest.current.read());
		};
	}, [store]);
}
export const placeOf = (store: EditorStore): Place => places.get(store) ?? null;

const within = (value: number) => Math.max(0, Math.min(1, value));

/** The top of what can be read: controls may lie over the scroller's edge. */
const readingLine = (scroller: HTMLElement) =>
	scroller.scrollTop + scrollRoom(scroller).top;
const scrollTo = (scroller: HTMLElement, line: number) => {
	scroller.scrollTop = line - scrollRoom(scroller).top;
};

/* ---------------------------- the editor's blocks ---------------------------- */

export function readBlocks(
	store: EditorStore,
	scroller: HTMLElement | null,
): Place {
	const list = scroller?.querySelector<HTMLElement>(".fo-blocks");
	if (!scroller || !list || scroller.scrollTop <= 0) return null;
	const tree = store.blockTree;
	const at = readingLine(scroller) - relativeTop(list, scroller);
	const index = blockIndexAtOffset(list, tree, at);
	if (index < 0) return null;
	const height = Math.max(1, blockHeight(list, tree, index));
	return {
		index,
		part: within((at - blockOffset(list, tree, index)) / height),
	};
}

export function showBlocks(
	store: EditorStore,
	scroller: HTMLElement | null,
	place: Place,
) {
	const list = scroller?.querySelector<HTMLElement>(".fo-blocks");
	if (!scroller || !list || !place) return;
	const tree = store.blockTree;
	const index = Math.min(place.index, tree.size - 1);
	if (index < 0) return;
	scrollTo(
		scroller,
		relativeTop(list, scroller) +
			blockOffset(list, tree, index) +
			place.part * blockHeight(list, tree, index),
	);
}

/* --------------------------------- the source -------------------------------- */

const linesOf = (store: EditorStore, g: SourceGeometry, index: number) => {
	const range = store.getRanges()[index];
	if (!range) return null;
	const top = g.lineTop(range.from);
	return {
		top,
		height: g.lineBottom(Math.min(range.to, g.lineCount() - 1)) - top,
	};
};

export function readSource(
	store: EditorStore,
	scroller: HTMLElement | null,
	g: SourceGeometry | null,
): Place {
	if (!scroller || !g?.lineCount() || scroller.scrollTop <= 0) return null;
	const at = readingLine(scroller);
	const index = store.indexAtSourceLine(g.lineAt(at));
	const lines = linesOf(store, g, index);
	return (
		lines && {
			index,
			part: within((at - lines.top) / Math.max(1, lines.height)),
		}
	);
}

export function showSource(
	store: EditorStore,
	scroller: HTMLElement | null,
	g: SourceGeometry | null,
	place: Place,
) {
	if (!scroller || !g?.lineCount() || !place) return;
	const last = store.state.blocks.length - 1;
	const lines = linesOf(store, g, Math.min(place.index, last));
	if (lines) scrollTo(scroller, lines.top + place.part * lines.height);
}

/* -------------------------------- the preview -------------------------------- */

/**
 * Its HTML does not say which block it is from. The headings are the same ones
 * in the same order, and between two of them it goes by share.
 */
function marks(
	store: EditorStore,
	scroller: HTMLElement,
	article: HTMLElement,
) {
	const { blocks } = store.state;
	const at: Array<[index: number, top: number]> = [
		[0, relativeTop(article, scroller)],
	];
	const headings = article.querySelectorAll(
		":scope > :is(h1, h2, h3, h4, h5, h6)",
	);
	const indices = blocks.flatMap((block, i) =>
		block.type === "heading" ? [i] : [],
	);
	if (headings.length === indices.length)
		indices.forEach((index, i) => {
			at.push([index, relativeTop(headings[i], scroller)]);
		});
	at.push([blocks.length, at[0][1] + article.offsetHeight]);
	return at;
}

/** The value on the other side, for one that lies between two marks. */
function across(
	list: Array<[number, number]>,
	from: 0 | 1,
	value: number,
): number {
	let i = 1;
	while (i < list.length - 1 && list[i][from] <= value) i++;
	const [a, b] = [list[i - 1], list[i]];
	const to = from === 0 ? 1 : 0;
	const share = within((value - a[from]) / Math.max(1e-6, b[from] - a[from]));
	return a[to] + share * (b[to] - a[to]);
}

export function readPreview(
	store: EditorStore,
	scroller: HTMLElement | null,
	article: HTMLElement | null,
): Place {
	if (!scroller || !article || scroller.scrollTop <= 0) return null;
	const at = across(marks(store, scroller, article), 1, readingLine(scroller));
	const index = Math.min(Math.floor(at), store.state.blocks.length - 1);
	return index < 0 ? null : { index, part: within(at - index) };
}

export function showPreview(
	store: EditorStore,
	scroller: HTMLElement | null,
	article: HTMLElement | null,
	place: Place,
) {
	if (!scroller || !article || !place) return;
	const list = marks(store, scroller, article);
	scrollTo(scroller, across(list, 0, place.index + place.part));
}
