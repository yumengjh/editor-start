import type { Block } from "../model/types";

/** Text in another size than its block's: the style sheet cannot know the first line. */
export const hasSizes = (block: Block) =>
	Boolean(block.content?.some((run) => run.marks?.size));

/** Top and bottom of the first line, by everything that is written in it. */
function firstLine(text: HTMLElement) {
	const range = text.ownerDocument.createRange();
	range.selectNodeContents(text);
	let top = 0;
	let bottom = 0;
	for (const rect of range.getClientRects()) {
		if (!rect.height) continue;
		if (!bottom) {
			({ top, bottom } = rect);
			continue;
		}
		const shared = Math.min(bottom, rect.bottom) - Math.max(top, rect.top);
		// Letters of any size in a line overlap; the next line hardly does.
		if (shared < Math.min(bottom - top, rect.height) / 2) break;
		top = Math.min(top, rect.top);
		bottom = Math.max(bottom, rect.bottom);
	}
	return bottom ? { top, bottom } : null;
}

/** Put the handle of a block with text beside the middle of its first line. */
export function placeHandle(blk: HTMLElement) {
	const gutter = blk.querySelector<HTMLElement>(":scope > .fo-blk-gutter");
	const text = blk.querySelector<HTMLElement>(
		":scope > .fo-blk-body > .fo-tb > [data-rich]",
	);
	if (!gutter || !text) return;
	const line = firstLine(text);
	// Without a letter there is nothing to measure: as the style sheet has it.
	gutter.style.top = line
		? `${(line.top + line.bottom) / 2 - blk.getBoundingClientRect().top - gutter.offsetHeight / 2}px`
		: "";
}
