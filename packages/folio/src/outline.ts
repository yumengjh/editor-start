import { blockIndexAtOffset } from "./dom/blockGeometry";
import type { OutlineItem } from "./store/derived";
import { idleThrottle } from "./store/schedule";
import type { EditorStore } from "./store/store";

/** The headings of a document, and which one the text in view belongs to. */
export interface DocumentOutline {
	/** The same array as before while no heading changed. */
	headings: readonly OutlineItem[];
	/** Id of a heading; null where there is none. */
	current: string | null;
}

/** Text this far below the top edge counts as read: headings stop above it. */
const READ_AT = 80;

/** Undefined where the text is not shown as blocks: then it cannot be told. */
function headingInView(store: EditorStore, root: HTMLElement | null) {
	const scroller = root?.querySelector<HTMLElement>(".fo-editor-scroller");
	const list = scroller?.querySelector<HTMLElement>(".fo-blocks");
	if (!scroller || !list) return undefined;
	const tree = store.blockTree;
	const offset =
		scroller.getBoundingClientRect().top +
		READ_AT -
		list.getBoundingClientRect().top;
	const index = blockIndexAtOffset(list, tree, offset);
	const heading = tree.headingAt(
		Math.max(0, tree.headingsBefore(index + 1) - 1),
	);
	return heading < 0 ? null : tree.idAt(heading);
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
	const look = () => {
		frame = null;
		const headings = store.getOutline();
		const seen = headingInView(store, root);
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
	look();
	return () => {
		off();
		changed.cancel();
		root?.removeEventListener("scroll", onScroll, { capture: true });
		if (frame !== null) cancelAnimationFrame(frame);
	};
}
