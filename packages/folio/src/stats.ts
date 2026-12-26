import { countWords } from "./markdown";
import { sliceRuns, textOf } from "./model/inline";
import type { DocStats } from "./store/derived";
import { idleThrottle } from "./store/schedule";
import type { EditorStore } from "./store/store";
import { getSourceEditor, onSourceSelection } from "./ui/source/registry";

/** What is selected, however it was: in one block, across several, or as text of the source. */
export interface SelectionStats {
	/** Words; each CJK character counts as one. */
	words: number;
	/** Characters other than whitespace. */
	chars: number;
	/** Blocks selected as a whole; 0 where it is text. */
	blocks: number;
}

/** How much is written, and how much of it is selected. */
export interface TextStats extends DocStats {
	/** Null while nothing is selected. */
	selected: SelectionStats | null;
}

const count = (text: string): SelectionStats => ({
	words: countWords(text),
	chars: text.replace(/\s/g, "").length,
	blocks: 0,
});

/** The text that the browser has selected in the editor: one block's, or the preview's. */
function nativeText(store: EditorStore, root: HTMLElement | null) {
	const doc = root?.ownerDocument;
	if (!root || !doc) return "";
	const active = doc.activeElement;
	if (active?.closest(".fo-source-scroller") && root.contains(active)) {
		const source = getSourceEditor(store);
		const { start, end } = source?.selection() ?? { start: 0, end: 0 };
		return source && end > start ? source.slice(start, end) : "";
	}
	// Code blocks and captions are fields of their own.
	const isText = (node: Node | null | undefined) => {
		const element = node instanceof Element ? node : node?.parentElement;
		// A panel beside the text is no part of it.
		return Boolean(
			element && root.contains(element) && !element.closest(".fo-side"),
		);
	};
	if (active instanceof HTMLTextAreaElement && isText(active))
		return active.value.slice(active.selectionStart, active.selectionEnd);
	const selection = doc.getSelection();
	return selection && !selection.isCollapsed && isText(selection.anchorNode)
		? selection.toString()
		: "";
}

function selectionStats(
	store: EditorStore,
	root: HTMLElement | null,
): SelectionStats | null {
	const blocks = store.blockRange();
	if (blocks)
		return {
			...store.countBlocks(blocks.start, blocks.end + 1),
			blocks: blocks.end - blocks.start + 1,
		};
	const range = store.textRange();
	if (range) {
		const { startIndex, endIndex, start, end } = range;
		const all = store.state.blocks;
		const part = (index: number, from: number, to?: number) => {
			const { content } = all[index];
			return content
				? count(textOf(sliceRuns(content, from, to)))
				: // A picture or a table between two texts is in it whole.
					store.countBlocks(index, index + 1);
		};
		const parts = [
			part(startIndex, start.offset),
			store.countBlocks(startIndex + 1, endIndex),
			part(endIndex, 0, end.offset),
		];
		return {
			words: parts.reduce((sum, { words }) => sum + words, 0),
			chars: parts.reduce((sum, { chars }) => sum + chars, 0),
			blocks: 0,
		};
	}
	const text = nativeText(store, root);
	return text ? count(text) : null;
}

export const readStats = (
	store: EditorStore,
	root: HTMLElement | null,
): TextStats => ({
	...store.getStats(),
	selected: selectionStats(store, root),
});

const same = (a: SelectionStats | null, b: SelectionStats | null) =>
	a === b ||
	(a !== null &&
		b !== null &&
		a.words === b.words &&
		a.chars === b.chars &&
		a.blocks === b.blocks);

/** Tells the counts at once, then in idle time whenever they change. */
export function watchStats(
	store: EditorStore,
	root: HTMLElement | null,
	listener: (stats: TextStats) => void,
): () => void {
	const doc = root?.ownerDocument ?? document;
	let last: TextStats | null = null;
	const look = () => {
		const next = readStats(store, root);
		if (
			last?.words === next.words &&
			last.chars === next.chars &&
			same(last.selected, next.selected)
		)
			return;
		last = next;
		listener(next);
	};
	const written = idleThrottle(look, 500);
	const selected = idleThrottle(look, 120, 200);
	const onSelection = () => selected.schedule();
	const offs = [
		store.subscribe((keys) => {
			if (keys.has("blocks")) written.schedule();
			if (keys.has("selection") || keys.has("mode")) selected.schedule();
		}),
		onSourceSelection(store, onSelection),
	];
	doc.addEventListener("selectionchange", onSelection);
	look();
	return () => {
		for (const off of offs) off();
		written.cancel();
		selected.cancel();
		doc.removeEventListener("selectionchange", onSelection);
	};
}
