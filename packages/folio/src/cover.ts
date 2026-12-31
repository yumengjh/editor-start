import type { PageWords } from "./layout/follow";
import type { FolioAPI } from "./options";

/**
 * A plugin takes over the page for a while, such as to draw on it:
 * `editor.openCover()`. The text stays where it is and is not written in, the
 * plugin's element lies over all of it and scrolls with it, and a bar of the
 * plugin's own is at the bottom instead of the editor's.
 */
export interface Cover {
	/**
	 * The plugin's name, or that with ":" and something after it: it closes when
	 * the plugin goes.
	 */
	name: string;
	/** For screen readers: a message key or literal text. */
	title: string;
	/**
	 * Fills the element over the text, which gets every press on it; returns what
	 * takes that away. The element is as wide as the editor and as high as all of
	 * the text.
	 */
	render(
		element: HTMLElement,
		cover: OpenCover,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	/**
	 * Fills the bar at the bottom, after `render`. It has no look of its own, and
	 * takes a press only where something is in it.
	 */
	bar?(
		element: HTMLElement,
		cover: OpenCover,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	/** A key was pressed. True: it was for this, and does nothing else. */
	key?(event: KeyboardEvent): boolean;
	/**
	 * Escape, or a phone's back button. True: something in it closed, such as a
	 * menu, and the cover itself stays.
	 */
	back?(): boolean;
	/** It closed, however that happened: once for each time it was opened. */
	onClose?(): void;
}

/** In the coordinates of the viewport. */
export interface Point {
	x: number;
	y: number;
}

/** Where a block that floats is kept, for something at a height of the page. */
export interface FloatPlace {
	/** Where it goes in `editor.getBlocks()`. */
	index: number;
	/** The line it is drawn from, in the coordinates of the viewport. */
	line: number;
}

export interface OpenCover {
	readonly editor: FolioAPI;
	/** The blocks, as wide as the text is. */
	readonly text: HTMLElement;
	/** What scrolls them, and the cover with them. */
	readonly scroller: HTMLElement;
	/**
	 * Where to put a block that floats (`schema.floats`) so that it moves with
	 * the block at `y`, a height in the viewport. It works in long documents as
	 * well, of which only a part is on the page.
	 */
	floatAt(y: number): FloatPlace;
	/**
	 * The words around the place of a block at `index` whose line is at the height
	 * `line` of the viewport, as `floatAt` has both: to which of them something
	 * there belongs, and where it is now. Kept in the block with the drawing, it
	 * stays at its words on a page of any width.
	 */
	words(place: FloatPlace): PageWords;
	/** How much larger the text is drawn than it is: 1 unless `magnify` is used. */
	readonly zoom: number;
	/**
	 * Draws the text larger, 1 to 8 times, without breaking its lines anew. What is
	 * at `at` stays there; by default the middle of what is in view. The cover is
	 * then as large as the text looks, and what is on it keeps its size. It is 1
	 * again when the cover closes.
	 */
	magnify(zoom: number, at?: Point): void;
	/**
	 * Scrolls the text, or the page around an editor that is as high as its text.
	 * False: it was at the end already.
	 */
	scrollBy(x: number, y: number): boolean;
	close(): void;
}

export interface CoverAPI {
	/**
	 * Shows it in place of the one that is there, in the "wysiwyg" mode. Null
	 * where the text cannot be written in, or that mode is not offered. It closes
	 * with `closeCover()`, by Escape, and when another mode is chosen.
	 */
	openCover(cover: Cover): OpenCover | null;
	closeCover(): void;
	/** The name of the one that is open. */
	getCover(): string | null;
}

/** For the host: `cover` in the options. */
export interface CoverOptions {
	/**
	 * A plugin covers the page. `close` is for the back button of a phone: what
	 * is open in it closes first. Returns whether the cover closed.
	 */
	onOpen?(close: () => boolean): void;
	/** It closed, in any way. */
	onClose?(): void;
}
