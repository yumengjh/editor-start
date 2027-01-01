/**
 * Core document model.
 *
 * A document is a flat, ordered list of blocks. Nesting (list indentation)
 * is expressed with an `indent` prop rather than a tree, which keeps every
 * operation (split, merge, move, select ranges) a simple array operation.
 *
 * Text-bearing blocks keep their inline content as `Run[]`: a run is a piece
 * of text that shares one set of marks.
 */

export interface Marks {
	bold?: true;
	italic?: true;
	/** Underline: `<u>` in Markdown, which has no syntax for it. */
	underline?: true;
	strike?: true;
	code?: true;
	link?: string;
	/** Text color (CSS color). */
	color?: string;
	/** Background / highlight color (CSS color). */
	bg?: string;
	/** Font size (CSS length, e.g. "18px"). */
	size?: string;
	/** How heavy, as in CSS: "300" to "900". Never beside `bold`. */
	weight?: string;
}

/** Marks stored as one inline `style` (a `<span style>` in Markdown). */
export type StyleMark = "color" | "bg" | "size" | "weight";
/**
 * Those of plugins are added when they are installed, by keys that the types do
 * not know: what others have written for `Marks` must still fit.
 */
export const STYLE_MARKS: StyleMark[] = ["color", "bg", "size", "weight"];

export type MarkKey = keyof Marks;
/** Marks that are simply on or off. */
export type ToggleMark = "bold" | "italic" | "underline" | "strike" | "code";

export interface Run {
	text: string;
	marks?: Marks;
}

export type BlockProps = Record<string, unknown>;

export interface Block<P extends BlockProps = BlockProps> {
	id: string;
	type: string;
	/** Inline content, present on text-bearing blocks. */
	content?: Run[];
	props: P;
}

export type ViewMode = "wysiwyg" | "split" | "source" | "preview";

/** Where to put the caret when a block receives focus. */
export type FocusPosition =
	| "start"
	| "end"
	| number
	| { start: number; end: number }
	/** In a table. */
	| { cell: [row: number, col: number]; start: number; end: number }
	| { x: number; edge: "top" | "bottom" };

export interface FocusTarget {
	blockId: string;
	position: FocusPosition;
}
