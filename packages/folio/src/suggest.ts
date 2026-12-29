/**
 * Words offered behind the caret, in light letters, for the user to accept or
 * not. The editor knows when one has stopped writing, draws them and takes the
 * keys; where the words come from is up to the plugin. They are never part of
 * the document: not saved, not counted, not copied, and nothing to undo.
 */
/** Where the caret stands: always behind the last letter of its block. */
export interface SuggestPlace {
	blockId: string;
	/** All of that block. */
	text: string;
}

export interface Suggester {
	/** How long nothing was written before it is asked, in ms. Asked each time. */
	pause(): number;
	/**
	 * What could come next, or null. Not asked while an input method composes, in
	 * a table's cell, or where the caret is not at the end. The signal is aborted
	 * as soon as the answer would be of no use.
	 */
	suggest(
		place: SuggestPlace,
		signal: AbortSignal,
	): Promise<string | null> | string | null;
	/** `whole`: nothing of it is left. Else it was one word. */
	onAccept?(part: string, whole: boolean): void;
	/**
	 * "written": the user wrote the same. "left": wrote something else, pressed
	 * Escape or went away.
	 */
	onDismiss?(why: "written" | "left"): void;
}

export interface SuggestAPI {
	/**
	 * Asks this one from now on, instead of the one before; one at a time, as
	 * there is one caret. Returns a function that ends it.
	 */
	suggestWith(suggester: Suggester): () => void;
}
