import type { FocusTarget } from "../model/types";
import { getOffsets } from "./selection";

/**
 * Where the caret is, or what is selected, in the text, code or table cell of
 * a block that has the focus. Not in fields of other blocks, such as captions:
 * they are not reached by `store.focus`.
 */
export function readCaret(field: Element | null): FocusTarget | null {
	const block = field?.closest<HTMLElement>("[data-block-id]");
	const blockId = block?.dataset.blockId;
	if (!field || !blockId) return null;
	if (field.matches(".fo-code-block .fo-code-area-input")) {
		const { selectionStart, selectionEnd } = field as HTMLTextAreaElement;
		return { blockId, position: { start: selectionStart, end: selectionEnd } };
	}
	if (!field.matches("[data-rich]")) return null;
	const offsets = getOffsets(field as HTMLElement);
	if (!offsets) return null;
	const cell = field.closest<HTMLElement>("[data-cell]")?.dataset.cell;
	if (cell) {
		const [row, col] = cell.split(":").map(Number);
		return { blockId, position: { cell: [row, col], ...offsets } };
	}
	const { start, end } = offsets;
	return { blockId, position: start === end ? start : offsets };
}
