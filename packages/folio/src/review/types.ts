import type { ReviewChange } from "./changes";

/** The set of what the user writes while changes are shown: see `ReviewSettings.own`. */
export const OWN = "own";

/** Changes that belong together: of one assistant, one person, one version. */
export interface ReviewSet {
	/** Unique among those shown. */
	id: string;
	/** Who or what proposes them. Shown as plain text. */
	by?: string;
	/**
	 * The reason for all of them. Said once, with the first that has none of its
	 * own, and kept in the record of each.
	 */
	why?: string;
	changes: readonly ReviewChange[];
}

export interface ReviewDecision {
	/** `"own"`: what the user wrote while they were shown. */
	set: string;
	/** Who proposed them. */
	by?: string;
	/** The ids of the changes. */
	changes: string[];
	/** The changes as they were carried out, or turned down. */
	made: ReviewChange[];
	/** Those of `changes` the user wrote in before deciding: `made` has them as they are now. */
	edited?: string[];
	/** Null: undone, it is to be decided on again. */
	accepted: boolean | null;
	/**
	 * Nobody decided here: the document has them, as it was opened or as another
	 * device wrote it. There is no record of that.
	 */
	found?: boolean;
}

/** What was decided about one change: who wanted it, why, and what it did. */
export interface ReviewRecord {
	id: string;
	/** When. */
	at: number;
	by?: string;
	/** The user's own. */
	own?: boolean;
	/** The user wrote in it before deciding; `change` has it with that. */
	edited?: boolean;
	accepted: boolean;
	/** Nobody was asked: it was done at once. For records the host adds itself. */
	direct?: boolean;
	/** With its reason (`why`). */
	change: ReviewChange;
	/** Pictures and files in it were too large to keep. */
	cut?: boolean;
}

/** Where the records of a document are kept. */
export interface ReviewRecords {
	/** In any order. */
	list(): Promise<ReviewRecord[]>;
	add(records: ReviewRecord[]): Promise<unknown>;
	/** A decision was undone. */
	remove(ids: string[]): Promise<unknown>;
	/** The page of the records covers the editor, and what closes it. */
	onOpen?(close: () => void): void;
	onClose?(): void;
}

/** The `review` option of the editor: for all changes that are shown. */
export interface ReviewSettings {
	/**
	 * What the user writes while changes are shown is marked like them, may get
	 * a note, and is decided on with them. It is in the document at once:
	 * accepting it takes the marks away, rejecting it brings back what was
	 * there. `by`: a name for it instead of "Me". Default false.
	 */
	own?: boolean | { by?: string };
	/**
	 * What is said about the changes, on cards beside the text: about all of
	 * them (default), or only the current one. Without room there it is always
	 * the current one, at the bottom.
	 */
	cards?: "all" | "current";
	/** Remember what was decided, to look up later: `review.openRecords()`. */
	records?: ReviewRecords;
}

export interface ReviewOptions {
	/** Show the changes in the text at once (default), or only mark where they are. */
	open?: boolean;
	/**
	 * What to begin with: the changes one by one (`"diff"`, default), or with
	 * `"auto"` the text as it would be, when more than half of it changes.
	 */
	look?: "diff" | "auto";
	/** The page stays where it is: one is at something else as they come. */
	stay?: boolean;
	/**
	 * Changes that come are gone to one after the other, as one would read them:
	 * the page scrolls to the next when the ones in sight can be seen, and does
	 * not wait until all of them have moved in. It ends as soon as the user
	 * scrolls, writes or decides; a button then offers to go on. It begins anew
	 * once all are decided on, or when it was left out and is given again. With
	 * `stay` nothing is scrolled until it is shown without. Default false.
	 */
	follow?: boolean;
	/** Leaving puts them away for good, instead of only out of sight. */
	temporary?: boolean;
	/** The editor's own buttons at the bottom. Default true. */
	bar?: boolean;
	/**
	 * Whose these are, where several show changes in one document: each replaces
	 * only its own, and is told only of its own. The ids of sets have to differ
	 * between them. Default "".
	 */
	source?: string;
	/**
	 * Blocks that are being worked on once more: what was proposed for them is
	 * still shown, but cannot be decided on until they are given anew.
	 */
	busy?: readonly string[];
	/**
	 * What was decided, right after the document has it. What the user wrote
	 * (`"own"`) is told to every source.
	 */
	onDecide?(decision: ReviewDecision): void;
}

/** The changes marked, or the text by itself: as it is, or with all of them. */
export type ReviewLook = "diff" | "before" | "after";

export interface ReviewState {
	/** The changes are shown in the text. */
	open: boolean;
	/** Marked, or the text before or after them. */
	look: ReviewLook;
	/** What is left to decide on. */
	count: number;
	/** Which one is current, from 0; -1 for none. */
	index: number;
	/** The current one is about words that were changed since. */
	conflict: boolean;
	/** How many decisions can be taken back. */
	decided: number;
}

/**
 * Changes someone proposes, shown in the text and decided on one by one. The
 * document has none of them until they are accepted; that is one step to undo,
 * and undoing it asks again.
 */
export interface ReviewAPI {
	/**
	 * Show proposed changes in place of those shown so far by the same `source`.
	 * Those the document has already count as accepted.
	 */
	show(sets: readonly ReviewSet[], options?: ReviewOptions): Promise<void>;
	/** Put them away without deciding: all, or those of one source. */
	close(source?: string): void;
	/** Null when there are none. */
	getState(): ReviewState | null;
	subscribe(listener: () => void): () => void;
	/** Show them in the text, or only mark where they are. */
	setOpen(open: boolean): void;
	/**
	 * Read the text without marks, before the changes or with all of them; those
	 * whose words were changed since are left out. Nothing is decided by it.
	 */
	setLook(look: ReviewLook): void;
	/** What going back does: from a text without marks to the marks, out of sight, or away when they are temporary. */
	leave(): void;
	next(): void;
	previous(): void;
	/**
	 * Makes the change of a block the current one; false: it has none. `scroll`
	 * also brings it into view, even a block that is only proposed.
	 */
	goTo(blockId: string, scroll?: boolean): boolean;
	/**
	 * The current one, or all that are left. All of them leaves out those whose
	 * words were changed since: they are decided on one by one.
	 */
	accept(all?: boolean): void;
	reject(all?: boolean): void;
	/**
	 * Take back what was accepted or rejected last, or the last few decisions;
	 * they are to be decided on again. What was written since stays.
	 */
	takeBack(decisions?: number): void;
	/** What was decided so far, about one block or all; needs the `records` setting. */
	openRecords(blockId?: string): Promise<void>;
	closeRecords(): void;
}
