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

/** The one handle of several selected blocks, see followPointer(). */
const FOLLOWS = "[data-follows]";

/** Put the handle of a block with text beside the middle of its first line. */
export function placeHandle(blk: HTMLElement) {
	const gutter = blk.querySelector<HTMLElement>(":scope > .fo-blk-gutter");
	const text = blk.querySelector<HTMLElement>(
		":scope > .fo-blk-body > .fo-tb > [data-rich]",
	);
	if (!gutter || !text || gutter.matches(FOLLOWS)) return;
	const line = firstLine(text);
	// Without a letter there is nothing to measure: as the style sheet has it.
	gutter.style.top = line
		? `${(line.top + line.bottom) / 2 - blk.getBoundingClientRect().top - gutter.offsetHeight / 2}px`
		: "";
}

const GLIDE = "fo-handle-glide";
const GLIDE_MS = 200;
const GLIDE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
/** The handle that was shown last in each list. */
const shown = new WeakMap<Element, HTMLElement>();

/**
 * The pointer is on another block: its handle comes from where the last one
 * is, as if there were one for all. Only the icon travels. The button is in
 * its place at once, to be pressed and to tell which block the pointer is on.
 */
export function glideHandle(blk: HTMLElement) {
	const gutter = blk.querySelector<HTMLElement>(":scope > .fo-blk-gutter");
	const list = blk.closest(".fo-blocks");
	const view = blk.ownerDocument.defaultView;
	if (!gutter || !list || !view) return;
	const last = shown.get(list);
	shown.set(list, gutter);
	// It may have been hidden a moment ago, for the one the pointer comes from.
	for (const each of gutter.getAnimations())
		if (each.id === GLIDE) each.cancel();
	if (
		!last?.isConnected ||
		last === gutter ||
		// Those of selected blocks stay where they are.
		blk.matches(".selected") ||
		last.parentElement?.matches(".selected") ||
		blk.ownerDocument.body.matches(".fo-dragging-blocks") ||
		view.matchMedia("(prefers-reduced-motion: reduce)").matches
	)
		return;
	const opacity = Number(view.getComputedStyle(last).opacity);
	const icon = gutter.querySelector(".fo-grip > svg");
	const from = last.querySelector(".fo-grip > svg")?.getBoundingClientRect();
	const to = icon?.getBoundingClientRect();
	// Faded out since, or not shown on this device.
	if (!opacity || !icon || !from?.width || !to?.width) return;
	const options = { id: GLIDE, duration: GLIDE_MS, easing: GLIDE_EASING };
	icon.animate(
		[
			{
				transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`,
			},
			{ transform: "none" },
		],
		options,
	);
	gutter.animate([{ opacity }, { opacity: 1 }], options);
	// What is behind it under the pointer waits for it to arrive.
	icon.parentElement?.animate(
		[{ backgroundColor: "transparent" }, {}],
		options,
	);
	last.animate([{ opacity: 0 }, { opacity: 0 }], options);
}

/**
 * Several blocks are selected: one handle for them all, as high as the pointer
 * is. It is that of the block there, so pressing and dragging it are the same.
 * Between two blocks it is that of the next one; `within` keeps it beside its
 * block, for a pointer above or below all that is selected.
 */
export function followPointer(blk: HTMLElement, y: number, within: boolean) {
	const gutter = blk.querySelector<HTMLElement>(":scope > .fo-blk-gutter");
	const list = blk.closest(".fo-blocks");
	if (!gutter || !list) return;
	if (!gutter.matches(FOLLOWS)) {
		stopFollowing(list);
		gutter.dataset.follows = "";
	}
	shown.set(list, gutter);
	const { top, bottom } = blk.getBoundingClientRect();
	const at = (within ? Math.max(top, Math.min(bottom, y)) : y) - top;
	gutter.style.top = `${at - gutter.offsetHeight / 2}px`;
}

/** Back to where the handle of a block is. */
export function stopFollowing(list: Element) {
	for (const gutter of list.querySelectorAll<HTMLElement>(FOLLOWS)) {
		delete gutter.dataset.follows;
		gutter.style.top = "";
		if (gutter.parentElement) placeHandle(gutter.parentElement);
	}
}
