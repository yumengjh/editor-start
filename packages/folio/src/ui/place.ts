import { type RefObject, useLayoutEffect, useRef } from "react";
import { relativeTop } from "../dom/blockGeometry";
import { scrollRoom } from "../dom/scrollRoom";
import type { Block } from "../model/types";
import type { EditorStore } from "../store/store";
import { useStore } from "./context";
import type { SourceGeometry } from "./source/types";
import type { VirtualListHandle } from "./virtual/VirtualList";

/**
 * Where one is in the document, the same for every view: the block at the top,
 * and how far into it. `null` is the very beginning.
 */
export type Place = { index: number; part: number } | null;

/** The same for the outside, and to be kept: the block by its id. */
export interface DocumentPlace {
	/** Id of the block at the top of what is in view. */
	block: string;
	/** How much of that block is above: 0 to 1. */
	part: number;
}

const places = new WeakMap<EditorStore, Place>();

/** The view that is open now. */
interface Shown {
	/** So much below the top of it, px; 0: where it opens again. */
	read(below?: number): Place;
	go(place: Place): void;
	/** What it is held at, or `null`. */
	held(): Place;
	/** It may be scrolled elsewhere now. */
	release(): void;
}
const shown = new WeakMap<EditorStore, Shown>();
/** Where it goes next was asked for, and is not only the place of the view before. */
const asked = new WeakSet<EditorStore>();
/** The list of blocks, while it draws only a part of them. */
const lists = new WeakMap<EditorStore, RefObject<VirtualListHandle | null>>();

interface KeptPlace {
	/** What scrolls: it is held there while what is above it still grows. */
	scroller?: () => HTMLElement | null;
	/** To go there later on, where that is more than `show`. */
	go?: (place: Place) => void;
}

/** A view opens where the one before it was, and hands its own place on. */
export function useKeptPlace(
	read: (below?: number) => Place,
	show: (place: Place) => void,
	{ scroller, go = show }: KeptPlace = {},
) {
	const store = useStore();
	const latest = useRef({ read, show, go, scroller });
	latest.current = { read, show, go, scroller };
	useLayoutEffect(() => {
		let held: Held | null = null;
		const release = () => {
			const was = held;
			held = null;
			was?.stop();
		};
		const holdAt = (place: Place) => {
			release();
			const element = latest.current.scroller?.();
			if (!element || !place) return;
			held = hold(
				store,
				element,
				place,
				(at) => latest.current.show(at),
				() => latest.current.read(),
				() => {
					held = null;
				},
			);
		};
		const view: Shown = {
			read: (below) => latest.current.read(below),
			go(place) {
				latest.current.go(place);
				holdAt(place);
			},
			held: () => held?.place() ?? null,
			release,
		};
		shown.set(store, view);
		const place = places.get(store) ?? null;
		if (place) latest.current.show(place);
		if (asked.delete(store) || lists.has(store)) holdAt(place);
		return () => {
			const at = view.held() ?? latest.current.read();
			release();
			if (shown.get(store) === view) shown.delete(store);
			places.set(store, at);
		};
	}, [store]);
}
export const placeOf = (store: EditorStore): Place => places.get(store) ?? null;

/**
 * For the list of blocks. A long document is first drawn whole, or not at all,
 * and as a list of which only a part is drawn once the code for that is there.
 * The browser would be at the beginning or the end of it after that.
 */
export function useListPlace(
	store: EditorStore,
	root: RefObject<HTMLElement | null>,
	list: RefObject<VirtualListHandle | null>,
	kind: "plain" | "virtual" | "none",
) {
	const was = useRef(kind);
	const before = useRef<Place>(null);
	// The last moment the rows of before are in the page.
	if (was.current !== kind)
		before.current =
			was.current === "none"
				? placeOf(store)
				: readBlocks(
						store,
						root.current?.closest<HTMLElement>("[data-scroller]") ?? null,
					);
	useLayoutEffect(() => {
		if (kind === "virtual") lists.set(store, list);
		const view = shown.get(store);
		if (was.current !== kind) {
			was.current = kind;
			const place = view?.held() ?? before.current;
			if (place) view?.go(place);
		}
		return () => {
			lists.delete(store);
		};
	}, [store, list, kind]);
}

const HOLDS_MS = 5000;
const GESTURES = ["wheel", "pointerdown", "touchstart", "keydown"] as const;

interface Held {
	place(): Place;
	stop(): void;
}

/**
 * A picture above that is only loaded now would push the text away. So it goes
 * there again whenever the page gets another size, for some seconds, and until
 * somebody does something or it is scrolled elsewhere.
 */
function hold(
	store: EditorStore,
	scroller: HTMLElement,
	{ index, part }: NonNullable<Place>,
	show: (place: Place) => void,
	read: () => Place,
	onLeave: () => void,
): Held {
	// Others may be put in before it meanwhile.
	const id = store.state.blocks[index]?.id;
	const place = (): Place => {
		const now = id === undefined ? -1 : store.indexOf(id);
		return now < 0 ? null : { index: now, part };
	};
	let letGo = () => {};
	const stop = () => {
		letGo();
		clearTimeout(timer);
		for (const type of GESTURES)
			document.removeEventListener(type, leave, true);
	};
	const leave = () => {
		stop();
		onLeave();
	};
	const timer = setTimeout(leave, HOLDS_MS);
	for (const type of GESTURES)
		document.addEventListener(type, leave, { capture: true, passive: true });
	const list = lists.get(store)?.current;
	// That one knows which scrolls are its own, and the heights it only guessed.
	letGo = list
		? list.hold(index, part, leave, (row) => depthIn(store, row, part))
		: holdPage(scroller, read, () => show(place()), leave);
	return { place, stop };
}

/** The same where all of the page is there. */
function holdPage(
	scroller: HTMLElement,
	read: () => Place,
	show: () => void,
	leave: () => void,
) {
	const line = () => {
		const place = read();
		return place ? place.index + place.part : 0;
	};
	let at = line();
	let top = scroller.scrollTop;
	let high = scroller.scrollHeight;
	const again = () => {
		show();
		at = line();
		top = scroller.scrollTop;
		high = scroller.scrollHeight;
	};
	const onScroll = () => {
		// This is the one from here; what has grown meanwhile is seen to below.
		if (Math.abs(scroller.scrollTop - top) < 2) return;
		// The browser itself has held the text, as something above it grew.
		if (scroller.scrollHeight !== high && Math.abs(line() - at) < 0.02) {
			top = scroller.scrollTop;
			high = scroller.scrollHeight;
			return;
		}
		// Of a scrollbar that is dragged nothing else may be heard.
		leave();
	};
	const sized = new ResizeObserver(again);
	sized.observe(scroller.querySelector(".fo-page") ?? scroller);
	scroller.addEventListener("scroll", onScroll, { passive: true });
	return () => {
		sized.disconnect();
		scroller.removeEventListener("scroll", onScroll);
	};
}

/* ----------------------------- for the outside ----------------------------- */

/** Where one is, for `editor.getPlace()`. */
export function readDocumentPlace(store: EditorStore): DocumentPlace | null {
	const view = shown.get(store);
	// While it is held there, what moves is not somebody who reads on.
	const place = view ? (view.held() ?? view.read()) : placeOf(store);
	const block = place && store.state.blocks[place.index];
	return block ? { block: block.id, part: place.part } : null;
}

/** What is so much below the top of the view that is open. */
export const readShown = (store: EditorStore, below: number): Place =>
	shown.get(store)?.read(below) ?? null;

/** Somebody is taken to a block: that counts from now on. */
export const leavePlace = (store: EditorStore) => shown.get(store)?.release();

/** For `editor.goToPlace()`: now, or as soon as there is a view. */
export function goToDocumentPlace(
	store: EditorStore,
	{ block, part }: DocumentPlace,
): boolean {
	const index = store.indexOf(block);
	if (index < 0) return false;
	store.reveal(block);
	const place = { index, part: within(part) };
	places.set(store, place);
	const view = shown.get(store);
	if (view) view.go(place);
	else asked.add(store);
	return true;
}

const within = (value: number) => Math.max(0, Math.min(1, value));

/** The top of what can be read: controls may lie over the scroller's edge. */
const readingLine = (scroller: HTMLElement) =>
	scroller.scrollTop + scrollRoom(scroller).top;
const scrollTo = (scroller: HTMLElement, line: number) => {
	scroller.scrollTop = line - scrollRoom(scroller).top;
};

/* ---------------------------- the editor's blocks ---------------------------- */

/** A block from its top to that of the next one: what is between them is its own too. */
interface Stretch {
	index: number;
	top: number;
	height: number;
}

const isVirtual = (list: HTMLElement) =>
	list.classList.contains("fo-blocks-virtual");

/** A list that draws only a part has each block in a row, and room between them. */
const rowsOf = (list: HTMLElement) =>
	(isVirtual(list) ? list.firstElementChild : list)?.children ?? [];
const blockIn = (row: Element) =>
	row.classList.contains("fo-virtual-row")
		? (row.querySelector(":scope > [data-block-id]") ?? row)
		: row;

/**
 * The rows on the page, which are more than the blocks while changes are
 * shown, and some of them are hidden. So each is known by its id.
 */
function stretchOf(
	store: EditorStore,
	list: HTMLElement,
	row: Element | null,
): Stretch | null {
	const blockOf = (row: Element) => {
		const block = blockIn(row) as HTMLElement;
		const id = block.dataset.blockId;
		return id !== undefined &&
			store.indexOf(id) >= 0 &&
			block.getBoundingClientRect().height > 0
			? block
			: null;
	};
	let own: HTMLElement | null = null;
	let at = row;
	for (; at && !own; at = own ? at : at.previousElementSibling)
		own = blockOf(at);
	if (!own) return null;
	let next: HTMLElement | null = null;
	for (let el = at?.nextElementSibling; el && !next; el = el.nextElementSibling)
		next = blockOf(el);
	const { top, bottom } = own.getBoundingClientRect();
	return {
		index: store.indexOf(own.dataset.blockId as string),
		top: top - list.getBoundingClientRect().top,
		height: Math.max(
			1,
			(next ? next.getBoundingClientRect().top : bottom) - top,
		),
	};
}

function stretchAt(
	store: EditorStore,
	list: HTMLElement,
	offset: number,
): Stretch | null {
	// The last one that begins above it.
	const rows = rowsOf(list);
	const from = list.getBoundingClientRect().top;
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (blockIn(rows[mid]).getBoundingClientRect().top - from <= offset)
			lo = mid + 1;
		else hi = mid;
	}
	const row = rows[lo - 1] ?? null;
	if (!isVirtual(list) || row?.classList.contains("fo-virtual-row"))
		return stretchOf(store, list, row);
	// Nothing is drawn there yet: by what the heights are thought to be.
	const tree = store.blockTree;
	const index = offset < 0 ? -1 : tree.indexAtOffset(offset);
	return index < 0
		? null
		: {
				index,
				top: tree.offsetOf(index),
				height: Math.max(1, tree.heightOf(index)),
			};
}

/** How far down in its row a place is, where that is drawn. */
function depthIn(
	store: EditorStore,
	row: HTMLElement,
	part: number,
): number | null {
	const found = stretchOf(store, row, row);
	// It is hidden: the end of the one before it.
	if (!found || row.offsetHeight === 0) return null;
	return found.top + part * found.height;
}

export function readBlocks(
	store: EditorStore,
	scroller: HTMLElement | null,
): Place {
	const list = scroller?.querySelector<HTMLElement>(".fo-blocks");
	if (!scroller || !list || scroller.scrollTop <= 0) return null;
	const at = readingLine(scroller) - relativeTop(list, scroller);
	const found = stretchAt(store, list, at);
	return (
		found && {
			index: found.index,
			part: within((at - found.top) / found.height),
		}
	);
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
	const found = isVirtual(list)
		? { index, top: tree.offsetOf(index), height: tree.heightOf(index) }
		: stretchOf(
				store,
				list,
				list.querySelector(
					`:scope > [data-block-id="${CSS.escape(tree.idAt(index))}"]`,
				),
			);
	if (!found) return;
	// It is hidden: the end of the one before it.
	const part = found.index === index ? place.part : 1;
	scrollTo(
		scroller,
		relativeTop(list, scroller) + found.top + part * found.height,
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
	below = 0,
): Place {
	if (!scroller || !g?.lineCount()) return null;
	if (!below && scroller.scrollTop <= 0) return null;
	const at = readingLine(scroller) + below;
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

/** Asked for on every frame while somebody scrolls. */
const headingIndices = new WeakMap<readonly Block[], number[]>();
function headingsIn(blocks: readonly Block[]): number[] {
	let indices = headingIndices.get(blocks);
	if (!indices) {
		indices = blocks.flatMap((block, i) =>
			block.type === "heading" ? [i] : [],
		);
		headingIndices.set(blocks, indices);
	}
	return indices;
}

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
	const indices = headingsIn(blocks);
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
	below = 0,
): Place {
	if (!scroller || !article) return null;
	if (!below && scroller.scrollTop <= 0) return null;
	const line = readingLine(scroller) + below;
	const at = across(marks(store, scroller, article), 1, line);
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
