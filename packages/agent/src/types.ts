/** Without importing the editor: only the shape matters, as in @yumg/yuetodo. */

export interface Run {
	text: string;
	marks?: object;
}
export interface DocBlock {
	id: string;
	type: string;
	content?: Run[];
	/** `indent`, a heading's `level`, a table's `rows: Run[][][]`, a code block's `code`. */
	props: Record<string, unknown>;
}

/** The same as the editor's `Place` (packages/folio/src/annotate.ts). */
export type Place =
	| { kind: "text"; block: string; from: number; to: number }
	| { kind: "block"; block: string }
	| {
			kind: "cells";
			block: string;
			from: [row: number, col: number];
			to: [row: number, col: number];
	  };

/** Of a part whose words are gone. */
interface Lost {
	lost?: true;
	/** Where it was: `block` then is only where its number is shown. */
	home?: Place;
}

/** A place, and what was there: to find it again when the text was changed. */
export type MarkPart = Lost &
	(
		| {
				kind: "text";
				block: string;
				from: number;
				to: number;
				quote: string;
				/** What is before and after it, up to 32 characters each. */
				around: [before: string, after: string];
				/** What it was before letters were taken away from it, one by one. */
				was?: string;
		  }
		| { kind: "block"; block: string; quote: string }
		| {
				kind: "cells";
				block: string;
				from: [row: number, col: number];
				to: [row: number, col: number];
				/** The cells' text: tabs between columns, line breaks between rows. */
				quote: string;
		  }
	);

export interface Mark {
	id: string;
	/** Given in the order they were added; never given again, nor changed. */
	no: number;
	/** They need not be next to each other. */
	parts: MarkPart[];
	note?: string;
	by: "me" | "ai";
	at: number;
}

export type LevelName =
	| "words"
	| "sentence"
	| "paragraph"
	| "cell"
	| "row"
	| "column"
	| "table"
	| "line"
	| "block"
	| "section"
	| "document";

/** One step of `−  this sentence  ＋`. */
export interface Level {
	name: LevelName;
	places: Place[];
}

/** Where marks are kept. Without one they are only in memory. */
export interface MarkStore {
	load(doc: string): Mark[] | Promise<Mark[]>;
	put(doc: string, marks: Mark[]): void | Promise<void>;
	remove(doc: string, ids: string[]): void | Promise<void>;
	/** Told when another device or window changed them; returns what ends it. */
	subscribe?(doc: string, listener: () => void): () => void;
}
