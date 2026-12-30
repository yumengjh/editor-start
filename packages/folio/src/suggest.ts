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
	/**
	 * The user asked for it (`suggestNow`), and did not only stop writing. Again,
	 * while words are shown: for others than these.
	 */
	wanted?: { insteadOf?: string };
}

/**
 * What came of `suggestNow`. "nowhere": the caret is in no text that could go
 * on. "left": it was of no use any more when it came.
 */
export type Suggested = "shown" | "nothing" | "failed" | "nowhere" | "left";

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
	/** Asked each time: the arrow to the right takes all of it, too. Default false. */
	arrow?(): boolean;
	/** Ask again at once when all of it was taken, without a pause. Default false. */
	goesOn?(): boolean;
	/**
	 * Others were asked for on the phone's toolbar. Without it the editor asks as
	 * for `suggestNow`; with it the plugin does, to say as well what went wrong.
	 */
	another?(): void;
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
	/**
	 * Asks now, without waiting for a pause: for a button. The caret goes to the
	 * end of its block, where the words are shown. Dots stand there meanwhile.
	 */
	suggestNow(): Promise<Suggested>;
}
