/**
 * Images in the HTML of a document, which knows no blocks: in the preview and
 * in the read-only renderer.
 */

import { type ImageProps, imageCaption, safeImageSrc } from "../../model/media";
import type { Block } from "../../model/types";
import type { ViewerImage } from "./viewer";

/** A figure of the document, not one inside a block of the host's. */
const PICTURES = ":scope > figure > img";
const OPENS = "data-opens";

/** Say that an image opens: for the pointer, the keyboard and screen readers. */
export function markImages(root: ParentNode, label: string) {
	for (const img of root.querySelectorAll<HTMLImageElement>(PICTURES)) {
		const src = img.getAttribute("src");
		if (!src || src === "#" || img.hasAttribute(OPENS)) continue;
		img.setAttribute(OPENS, "");
		img.tabIndex = 0;
		img.setAttribute("role", "button");
		img.setAttribute("aria-label", img.alt ? `${label}: ${img.alt}` : label);
	}
}

const srcOf = (block: Block) => safeImageSrc(String(block.props.src ?? ""));

/**
 * Which block each image in the page is. They come in the order of the blocks;
 * of a long document only some sections are there, each with the id of its
 * first block.
 */
export function picturesIn(
	article: HTMLElement,
	blocks: readonly Block[],
	indexOf: (id: string) => number,
): Map<HTMLImageElement, Block> {
	const found = new Map<HTMLImageElement, Block>();
	const sections = article.querySelectorAll<HTMLElement>(
		":scope > .fo-preview-section",
	);
	for (const part of sections.length ? sections : [article]) {
		let at = part === article ? 0 : indexOf(part.dataset.key ?? "");
		if (at < 0) continue;
		for (const img of part.querySelectorAll<HTMLImageElement>(PICTURES)) {
			const src = img.getAttribute("src");
			let next = at;
			while (
				next < blocks.length &&
				(blocks[next].type !== "image" || srcOf(blocks[next]) !== src)
			)
				next++;
			// Of a block the host made: no image of the document has its address.
			if (next === blocks.length) continue;
			found.set(img, blocks[next]);
			at = next + 1;
		}
	}
	return found;
}

/** What the viewer shows of an image block. */
export const viewerImage = (block: Block): ViewerImage => ({
	id: block.id,
	src: srcOf(block),
	alt: String(block.props.alt ?? ""),
	caption: imageCaption(block.props as ImageProps),
	ready: Boolean(block.props.src),
});

/** Listen for an image being opened, by a press or a key. Returns what stops it. */
export function onOpenImage(
	article: HTMLElement,
	open: (img: HTMLImageElement) => void,
): () => void {
	const imageOf = (e: Event) =>
		e.target instanceof HTMLImageElement && e.target.hasAttribute(OPENS)
			? e.target
			: null;
	const onClick = (e: MouseEvent) => {
		const img = imageOf(e);
		// The host may have something of its own for them.
		if (img && !e.defaultPrevented) open(img);
	};
	const onKey = (e: KeyboardEvent) => {
		const img = imageOf(e);
		if (!img || (e.key !== "Enter" && e.key !== " ")) return;
		if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
		e.preventDefault();
		open(img);
	};
	article.addEventListener("click", onClick);
	article.addEventListener("keydown", onKey);
	return () => {
		article.removeEventListener("click", onClick);
		article.removeEventListener("keydown", onKey);
	};
}
