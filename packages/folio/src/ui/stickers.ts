/** Putting stickers into the document, and finding their place in it. */

import { floats, type StickerProps, stickerProps } from "../model/sticker";
import type { Block } from "../model/types";
import type { StickerItem } from "../options";
import { insertBlock } from "../store/commands";
import type { EditorStore } from "../store/store";
import type { Runtime } from "./context";
import {
	MOUNTED_BLOCKS,
	SCROLLER_SELECTOR,
	scrollport,
} from "./virtual/blockGeometry";

/** Only valid on this page, or too long to be an address: store a copy. */
const LOCAL = /^(data|blob):/i;

const ratioOf = (src: string) =>
	new Promise<number | undefined>((resolve) => {
		const image = new Image();
		image.onload = () =>
			resolve(image.naturalWidth / image.naturalHeight || undefined);
		image.onerror = () => resolve(undefined);
		image.src = src;
	});

/**
 * Insert a sticker after the block being edited and select it. The document
 * gets its own copy, stored like any picture, so that deleting the sticker
 * from its pack changes no document.
 */
export async function insertSticker(
	{ store, uploads }: Runtime,
	{ src, name }: StickerItem,
) {
	const read = async () => {
		const data = await (await fetch(src)).blob();
		return new File([data], name, { type: data.type });
	};
	const [file, ratio] = await Promise.all([
		// A page's security policy can forbid reading data: addresses.
		LOCAL.test(src) ? read().catch(() => null) : null,
		ratioOf(src),
	]);
	if (!file && /^blob:/i.test(src))
		throw new Error("Folio: the sticker's picture cannot be read");
	const id = insertBlock(
		store,
		"sticker",
		stickerProps({ src: file ? "" : src, name, ratio }),
	);
	if (file) uploads.store(id, file);
}

const boxOf = (row: HTMLElement) =>
	// Rows of a long document hold their block's margins.
	(
		row.closest<HTMLElement>("li[data-virtual-index]") ?? row
	).getBoundingClientRect();

/** The height at which a block without any would be, before or after `row`. */
function lineAt(row: HTMLElement, after: boolean): number {
	if (row.closest("li[data-virtual-index]"))
		return after ? boxOf(row).bottom : boxOf(row).top;
	// Collapsing margins decide it: let the browser do that.
	const probe = document.createElement("div");
	row.parentElement?.insertBefore(probe, after ? row.nextSibling : row);
	const { top } = probe.getBoundingClientRect();
	probe.remove();
	return top;
}

/**
 * Put a free sticker's centre at a point of the viewport. It is kept at the
 * block it is over, so that it moves with that block: before it, where typing
 * in the block does not move the sticker; or after it when the block is so
 * tall that a long document may not have its start on the page.
 */
export function dropSticker(
	store: EditorStore,
	host: HTMLElement,
	id: string,
	centre: { x: number; y: number },
	patch: Partial<StickerProps>,
) {
	const box = host.getBoundingClientRect();
	const at = (line: number): Partial<StickerProps> => ({
		...patch,
		place: "free",
		x: (centre.x - box.left) / box.width,
		y: (centre.y - line) / box.width,
	});
	const moved = (block: Block, props: Partial<StickerProps>): Block => ({
		...block,
		props: stickerProps({ ...block.props, ...props }),
	});

	let row: HTMLElement | null = null;
	let nearest = Number.POSITIVE_INFINITY;
	for (const el of host
		.closest(".fo-blocks")
		?.querySelectorAll<HTMLElement>(MOUNTED_BLOCKS) ?? []) {
		const other = store.get(el.dataset.blockId ?? "");
		if (!other || other.id === id || floats(other)) continue;
		const { top, bottom } = boxOf(el);
		const away = Math.max(top - centre.y, centre.y - bottom, 0);
		if (away >= nearest) continue;
		nearest = away;
		row = el;
	}
	if (!row) {
		store.update(id, (block) => moved(block, at(box.top)));
		return;
	}
	const target = row.dataset.blockId ?? "";
	const { top, bottom } = boxOf(row);
	const scroller = host.closest<HTMLElement>(SCROLLER_SELECTOR);
	const port = scroller ? scrollport(scroller) : null;
	const screen = port ? port.bottom - port.top : window.innerHeight;
	const after =
		// The first block has a look of its own that depends on being first.
		store.indexOf(target) === 0 || centre.y > bottom || centre.y - top > screen;
	const props = at(lineAt(row, after));
	const { blocks } = store.state;
	const self = blocks[store.indexOf(id)];
	const others = blocks.filter((block) => block.id !== id);
	const index = others.findIndex((block) => block.id === target);
	others.splice(after ? index + 1 : index, 0, moved(self, props));
	store.commit(others);
}

/** Whether a point is on a letter of the text there. */
function onLetter(x: number, y: number): boolean {
	const doc = document as Document & {
		caretPositionFromPoint?(
			x: number,
			y: number,
		): { offsetNode: Node; offset: number } | null;
		caretRangeFromPoint?(x: number, y: number): Range | null;
	};
	const range = doc.caretRangeFromPoint?.(x, y);
	const position = range ? null : doc.caretPositionFromPoint?.(x, y);
	const node = range?.startContainer ?? position?.offsetNode;
	const offset = range?.startOffset ?? position?.offset ?? 0;
	if (!(node instanceof Text)) return false;
	const letters = document.createRange();
	letters.setStart(node, Math.max(0, offset - 1));
	letters.setEnd(node, Math.min(node.length, offset + 1));
	return Array.from(letters.getClientRects()).some(
		(box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
	);
}

/**
 * The sticker under the text at a point where the text has no letters. The
 * text above takes every press, so this is how such a sticker is reached.
 */
export function stickerBehind(
	root: HTMLElement,
	x: number,
	y: number,
): string | null {
	const boxes = root.querySelectorAll<HTMLElement>(
		".fo-sticker[data-behind] .fo-sticker-box",
	);
	for (const box of Array.from(boxes).reverse()) {
		const { left, right, top, bottom } = box.getBoundingClientRect();
		if (x < left || x > right || y < top || y > bottom) continue;
		if (onLetter(x, y)) return null;
		return box.closest<HTMLElement>("[data-block-id]")?.dataset.blockId ?? null;
	}
	return null;
}
