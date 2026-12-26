/**
 * Places in a document, and what plugins show at them: `editor.getRange()`,
 * `editor.placeAt()`, `editor.annotate()` and `editor.pick()`. Nothing of it is
 * in the document.
 */
import type { FolioAPI } from "./options";

/** What a person can point at. */
export type Place =
	/** Words of a block; of a code block, in its code. */
	| { kind: "text"; block: string; from: number; to: number }
	| { kind: "block"; block: string }
	/** Of a table, both ends included. */
	| {
			kind: "cells";
			block: string;
			from: [row: number, col: number];
			to: [row: number, col: number];
	  };

export interface EditorRange {
	/** In the order of the document; never empty. */
	places: Place[];
	/** Where that is, seen from the window; null while it is not drawn. */
	rect: DOMRect | null;
}

export interface AnnotationCard {
	/**
	 * Draws the card's content into `element`, in a `.fo-review-card`. It is
	 * drawn once for as long as it is in one place: `update` is told when the
	 * annotations were given anew. What has `data-held` cannot be dragged by.
	 */
	render(
		element: HTMLElement,
		context: AnnotationCardContext,
	): { update?(): void; destroy?(): void } | undefined;
}

export interface AnnotationCardContext {
	editor: FolioAPI;
	/** Beside the text, or at the bottom where there is no room for that. */
	where: "beside" | "below";
}

export interface Annotation {
	/** Unique among those of its owner. */
	id: string;
	places: readonly Place[];
	/**
	 * How the words are drawn. "mark": underlined, on a light ground; "hint":
	 * only underlined; "none": not at all, such as when they are gone.
	 */
	look?: "mark" | "hint" | "none";
	/** The number in the margin; without one there is no button. */
	label?: string;
	/** Read out for the number, and shown when the pointer rests on it. */
	title?: string;
	/** There is something new to see. */
	news?: boolean;
	/** The one that is worked on. */
	current?: boolean;
	/** The line to its card is there also while it is not the current one. */
	line?: boolean;
	/** Somebody is at work there: a frame runs around its blocks. */
	busy?: boolean;
	/**
	 * How far it is, in a few words. Where there is no room for the cards beside
	 * the text, it is shown for those whose card is not open, and leads there.
	 */
	status?: string;
	/**
	 * Blocks for which changes are proposed because of it: what is said about
	 * those, and to accept them, is on this card, and not on one of its own.
	 */
	joins?: readonly string[];
	/** The number was pressed. */
	onOpen?(): void;
	card?: AnnotationCard;
}

/** While one points at things instead of writing. */
export interface Picking {
	/** A tap: `from` and `to` are the same, or it is a whole block or a cell. */
	onPoint(place: Place): void;
	/** Words were selected by dragging, or by a long press. */
	onSelect(range: EditorRange): void;
	/** Escape. */
	onLeave(): void;
}

export interface AnnotateAPI {
	/** What is selected, however it was; null when nothing is. */
	getRange(): EditorRange | null;
	/** What is at a point of the window. */
	placeAt(x: number, y: number): Place | null;
	/** Shows these of `owner`, instead of those before; none: `[]`. */
	annotate(owner: string, annotations: readonly Annotation[]): void;
	/**
	 * Nothing can be written and no keyboard comes up, until it is called with
	 * null. Words can still be selected.
	 */
	pick(picking: Picking | null): void;
}
