/**
 * What is used of the editor (`@yumg/yueditor`), by its shape: neither package
 * depends on the other.
 */
import type { BoardTheme } from "../options";
import type { AtWords, InkProps } from "./data";

export interface EditorBlock {
	id: string;
	type: string;
	props: Record<string, unknown>;
}

export interface InkBlockContext {
	block: { id: string; props: InkProps };
	/** For a comparison: as it was, and which of the two is asked for. */
	was?: { props: InkProps };
	side?: "before" | "after";
}

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}
/** From the old place to that on this page, for what is between `from` and `to`. */
export interface Move {
	sx: number;
	sy: number;
	dx: number;
	dy: number;
	from?: number;
	to?: number;
}
/** What the page knows of its words, from the line of a block on. */
export interface PageWords {
	readonly width: number;
	at(box: Box, over?: boolean): AtWords;
	follow(at: AtWords, bounds: Box): Move[];
}

export interface PageCover {
	name: string;
	title: string;
	render(element: HTMLElement, cover: OpenedPage): () => void;
	bar(element: HTMLElement, cover: OpenedPage): () => void;
	key(event: KeyboardEvent): boolean;
	back(): boolean;
	onClose(): void;
}

export interface OpenedPage {
	readonly editor: PageEditor;
	readonly text: HTMLElement;
	readonly scroller: HTMLElement;
	floatAt(y: number): { index: number; line: number };
	words(place: { index: number; line: number }): PageWords;
	readonly zoom: number;
	magnify(zoom: number, at?: { x: number; y: number }): void;
	scrollBy(x: number, y: number): boolean;
	close(): void;
}

export interface PageEditor {
	readonly root: HTMLElement | null;
	readonly locale: string;
	getTheme(): BoardTheme;
	isReadOnly(): boolean;
	getMode(): string;
	getBlocks(): EditorBlock[];
	readonly store: {
		readonly state: { readonly canUndo: boolean; readonly canRedo: boolean };
		// biome-ignore lint/suspicious/noExplicitAny: the editor's own blocks have more
		commit(blocks: any[], options?: { focus?: null }): void;
		/** `quiet`: no caret, and so no keyboard. */
		undo(quiet?: boolean): void;
		redo(quiet?: boolean): void;
	};
	subscribe(listener: (change: { origin: string }) => void): () => void;
	/** Keep a picture as the host wants it; says its `src`. */
	storeImage(file: File): Promise<string>;
	/** Another address for a picture, wherever it is, also in the steps of undo. */
	replacePicture(from: string, to: string): void;
	openCover(cover: PageCover): OpenedPage | null;
	closeCover(): void;
	getCover(): string | null;
}
