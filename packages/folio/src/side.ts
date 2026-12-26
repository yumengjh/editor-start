import type { FolioAPI } from "./options";

/**
 * A panel of a plugin beside the document, which stays open while one writes:
 * `editor.openSide()`.
 */

/** Pushes the text aside, floats over it, or comes up from below on a phone. */
export type SideLook = "docked" | "floating" | "sheet";

/** What a plugin shows beside the document for as long as the user wants it. */
export interface SidePanel {
	/**
	 * The plugin's name, or that with ":" and something after it: it closes when
	 * the plugin goes. Where it was and how large is kept under it, on this device.
	 */
	name: string;
	/** For screen readers: a message key or literal text. */
	title: string;
	/**
	 * Fills the panel, once for as long as it is open, whatever it looks like;
	 * returns what takes it away. It may be a moment until it is asked for: the
	 * panel's code is fetched the first time.
	 */
	render(
		element: HTMLElement,
		side: OpenSide,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	/** Fills the row at the top, before the editor's own buttons. */
	header?(
		element: HTMLElement,
		side: OpenSide,
		// biome-ignore lint/suspicious/noConfusingVoidType: a renderer may return nothing
	): (() => void) | undefined | void;
	/** The button it was opened with: a floating one grows out of it. */
	from?(): Element | null;
	/** It closed, however that happened: once for each time it was opened. */
	onClose?(): void;
}

export interface OpenSide {
	readonly editor: FolioAPI;
	readonly look: SideLook;
	/** Another look was chosen, or the window became another one. */
	subscribe(listener: () => void): () => void;
	close(): void;
}

export interface SideAPI {
	/** Shows it in place of the one that is there. The same one again: stays as it is. */
	openSide(panel: SidePanel): OpenSide;
	closeSide(): void;
	/** The name of the one that is open. */
	getSide(): string | null;
}
