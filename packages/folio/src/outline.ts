import { blockIndexAtOffset } from "./dom/blockGeometry";
import { scrollRoom } from "./dom/scrollRoom";
import type { OutlineItem } from "./store/derived";
import { idleThrottle } from "./store/schedule";
import type { EditorStore } from "./store/store";
import { readShown } from "./ui/place";

/** The headings of a document, and which one the text in view belongs to. */
export interface DocumentOutline {
	/** The same array as before while no heading changed. */
	headings: readonly OutlineItem[];
	/** Id of a heading; null where there is none. */
	current: string | null;
}

/** Text this far below the top edge counts as read: headings stop above it. */
const READ_AT = 80;
/** They stop this far below what lies over the text, at the most. */
const STOPS = 32;

/**
 * How far down in the window the text counts as read. Over the last screen that
 * goes down with the eye, as the page cannot go on: so the last heading gets its
 * turn too. Less so where there is not a whole screen to scroll.
 */
export function readAt(port: {
	scrollTop: number;
	clientHeight: number;
	scrollHeight: number;
	/** Of controls over its upper edge. */
	top: number;
}): number {
	const { scrollTop, clientHeight, scrollHeight, top } = port;
	const at = Math.max(READ_AT, top + STOPS);
	const all = scrollHeight - clientHeight;
	if (all <= 0) return at;
	const left = Math.max(0, all - Math.max(0, scrollTop));
	const share = Math.max(0, 1 - left / Math.min(all, clientHeight));
	return at + Math.max(0, clientHeight - at - 40) * share ** 2;
}

/** What scrolls in the view that is open. */
function scrollerOf(store: EditorStore, root: HTMLElement | null) {
	const { mode } = store.state;
	return root?.querySelector<HTMLElement>(
		mode === "source" || mode === "preview"
			? "[data-scroller]"
			: ".fo-editor-scroller",
	);
}

/** Undefined where no view is open: then it cannot be told. */
function headingInView(
	store: EditorStore,
	scroller: HTMLElement | null | undefined,
) {
	const picked = chosen.get(store)?.id;
	if (picked && store.get(picked)) return picked;
	const { mode } = store.state;
	if (!scroller) return undefined;
	const { top } = scrollRoom(scroller);
	const { scrollTop, clientHeight, scrollHeight } = scroller;
	const at = readAt({ scrollTop, clientHeight, scrollHeight, top });
	const tree = store.blockTree;
	let index: number;
	if (mode === "source" || mode === "preview")
		index = readShown(store, at - top)?.index ?? 0;
	else {
		const list = scroller.querySelector<HTMLElement>(".fo-blocks");
		if (!list) return undefined;
		const offset =
			scroller.getBoundingClientRect().top +
			at -
			list.getBoundingClientRect().top;
		index = blockIndexAtOffset(list, tree, offset);
	}
	const heading = tree.headingAt(
		Math.max(0, tree.headingsBefore(index + 1) - 1),
	);
	return heading < 0 ? null : tree.idAt(heading);
}

/** One that somebody asked for, until they do something else. */
interface Chosen {
	id: string;
	end(): void;
}
const chosen = new WeakMap<EditorStore, Chosen>();
const watchers = new WeakMap<EditorStore, Set<() => void>>();
const OTHERS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/**
 * Taken to a heading, that is the one that is read, also where the page ends
 * before it gets to the top.
 */
export function choose(
	store: EditorStore,
	root: HTMLElement | null,
	id: string,
) {
	chosen.get(store)?.end();
	const end = () => {
		chosen.delete(store);
		for (const type of OTHERS) root?.removeEventListener(type, end, true);
	};
	for (const type of OTHERS)
		root?.addEventListener(type, end, { capture: true, passive: true });
	chosen.set(store, { id, end });
	for (const look of watchers.get(store) ?? []) look();
}

/**
 * Tells the outline at once, then whenever a heading changes (in idle time)
 * or another one comes into view.
 */
export function watchOutline(
	store: EditorStore,
	root: HTMLElement | null,
	listener: (outline: DocumentOutline) => void,
): () => void {
	let last: DocumentOutline | null = null;
	let frame: number | null = null;
	// To look for it takes longer than all the rest, in a long outline before it.
	let scroller: HTMLElement | null | undefined;
	let mode = store.state.mode;
	const look = () => {
		frame = null;
		const headings = store.getOutline();
		if (!scroller?.isConnected || mode !== store.state.mode) {
			mode = store.state.mode;
			scroller = scrollerOf(store, root);
		}
		const seen = headingInView(store, scroller);
		const current = seen === undefined ? (last?.current ?? null) : seen;
		if (last?.headings === headings && last.current === current) return;
		last = { headings, current };
		listener(last);
	};
	const onScroll = () => {
		frame ??= requestAnimationFrame(look);
	};
	const changed = idleThrottle(look, 500);
	const off = store.subscribe((keys) => {
		if (keys.has("blocks")) changed.schedule();
	});
	// Captured at the root: the scroller is another one after a change of mode.
	root?.addEventListener("scroll", onScroll, { capture: true, passive: true });
	const all = watchers.get(store) ?? new Set();
	watchers.set(store, all.add(onScroll));
	look();
	return () => {
		all.delete(onScroll);
		off();
		changed.cancel();
		root?.removeEventListener("scroll", onScroll, { capture: true });
		if (frame !== null) cancelAnimationFrame(frame);
	};
}

/** A heading as a list shows it. */
export interface OutlineRow extends OutlineItem {
	/** Whether what is beneath it shows; undefined where nothing is. */
	open?: boolean;
}

/**
 * The headings without those beneath a folded one. A title that all the others
 * are beneath cannot be folded: nothing would be left.
 */
export function outlineRows(
	headings: readonly OutlineItem[],
	folded: ReadonlySet<string>,
): OutlineRow[] {
	const title = headings[0];
	const titled = headings.every(({ level }, i) => !i || level > title.level);
	const rows: OutlineRow[] = [];
	/** What is deeper than this is folded. */
	let under = Number.POSITIVE_INFINITY;
	headings.forEach((heading, i) => {
		const { id, level } = heading;
		if (level > under) return;
		const parent = headings[i + 1]?.level > level && !(titled && i === 0);
		const open = parent ? !folded.has(id) : undefined;
		rows.push({ ...heading, open });
		under = open === false ? level : Number.POSITIVE_INFINITY;
	});
	return rows;
}

/** The row that the text in view belongs to, or that its heading is folded into. */
export function markedRow(
	{ headings, current }: DocumentOutline,
	rows: readonly OutlineRow[],
): string | undefined {
	if (current === null) return undefined;
	let row = 0;
	for (const { id } of headings) {
		if (rows[row]?.id === id) row++;
		if (id === current) return rows[row - 1]?.id;
	}
	return undefined;
}

/** Which headings are folded in the lists of one editor, until it is gone. */
export interface Folds {
	get(): ReadonlySet<string>;
	toggle(id: string): void;
	subscribe(listener: () => void): () => void;
}
const foldsByStore = new WeakMap<EditorStore, Folds>();

export function foldsOf(store: EditorStore): Folds {
	const known = foldsByStore.get(store);
	if (known) return known;
	let folded: ReadonlySet<string> = new Set();
	const listeners = new Set<() => void>();
	const folds: Folds = {
		get: () => folded,
		toggle(id) {
			const next = new Set(folded);
			if (!next.delete(id)) next.add(id);
			folded = next;
			for (const listener of listeners) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
	foldsByStore.set(store, folds);
	return folds;
}
