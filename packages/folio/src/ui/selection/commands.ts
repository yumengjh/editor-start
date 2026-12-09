/** Formatting commands over the store's cross-block text selection. */
import type { Block, MarkKey, Marks, ToggleMark } from "../../model/types";
import type { OrderedTextRange } from "../../store/selection";
import type { EditorStore } from "../../store/store";
import {
	applyRangeMarks,
	rangeState,
	setRangeMark,
	toggleRangeMark,
} from "./model";

/**
 * Replace the blocks of the text range with `fn`'s result in one undo step.
 * The selection stays: block ids and text lengths do not change.
 */
function formatRange(
	store: EditorStore,
	fn: (blocks: readonly Block[], range: OrderedTextRange) => Block[] | null,
): boolean {
	const range = store.textRange();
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
