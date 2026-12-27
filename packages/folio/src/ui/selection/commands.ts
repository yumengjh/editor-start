/** Formatting commands over what the store has selected: text across blocks, or whole blocks. */
import { lengthOf } from "../../model/inline";
import type {
	Block,
	MarkKey,
	Marks,
	StyleMark,
	ToggleMark,
} from "../../model/types";
import type { OrderedTextRange } from "../../store/selection";
import type { EditorStore } from "../../store/store";
import {
	applyRangeMarks,
	firstCovered,
	rangeState,
	setRangeMark,
	toggleRangeMark,
} from "./model";

/** The selected text; of whole blocks that is all they have. */
function selectedRange(store: EditorStore): OrderedTextRange | null {
	const range = store.blockRange();
	if (!range) return store.textRange();
	const { blocks } = store.state;
	const last = blocks[range.end];
	return {
		start: { blockId: blocks[range.start].id, offset: 0 },
		end: { blockId: last.id, offset: lengthOf(last.content) },
		startIndex: range.start,
		endIndex: range.end,
		backward: false,
	};
}

/**
 * Replace the blocks of the selected range with `fn`'s result in one undo step.
 * The selection stays: block ids and text lengths do not change.
 */
function formatRange(
	store: EditorStore,
	fn: (blocks: readonly Block[], range: OrderedTextRange) => Block[] | null,
): boolean {
	const range = selectedRange(store);
	if (!range) return false;
	const next = fn(store.state.blocks, range);
	if (next) store.splice(range.startIndex, next.length, next);
	return true;
}

/** Whether a cross-block text selection is active. */
export function hasTextSelection(store: EditorStore) {
	return store.state.selection?.kind === "text";
}

export const toggleSelectionMark = (store: EditorStore, key: ToggleMark) =>
	formatRange(store, (blocks, range) => toggleRangeMark(blocks, range, key));

export const setSelectionMark = (
	store: EditorStore,
	key: MarkKey,
	value: Marks[MarkKey] | undefined,
) =>
	formatRange(store, (blocks, range) =>
		setRangeMark(blocks, range, key, value),
	);

export const applySelectionMarks = (store: EditorStore, marks: Marks | null) =>
	formatRange(store, (blocks, range) => applyRangeMarks(blocks, range, marks));

export function selectionState(store: EditorStore) {
	const range = store.textRange();
	return range ? rangeState(store.state.blocks, range) : null;
}

/**
 * Formats the text of the selected blocks: they have no field with the caret
 * in it to do so. Null when no blocks are selected, or none with text.
 */
export function blocksFormat(store: EditorStore) {
	const range = store.blockRange() && selectedRange(store);
	const first = range && firstCovered(store.state.blocks, range);
	if (!first) return null;
	return {
		/** The first block with text, whose look stands for all. */
		blockId: first.id,
		state: () => rangeState(store.state.blocks, range),
		toggle: (key: ToggleMark) => toggleSelectionMark(store, key),
		applyMarks: (marks: Marks | null) => applySelectionMarks(store, marks),
		setStyle: (key: StyleMark, value: string | undefined) =>
			setSelectionMark(store, key, value),
	};
}
