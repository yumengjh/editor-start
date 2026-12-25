import type { RefObject } from "react";
import type { EditorStore } from "../../store/store";

/**
 * Where the source lines are, for the split view's scroll sync and caret
 * reveal. Positions are in the scroller's scroll coordinates (the space of
 * `scrollTop`). Lines are 0-based.
 */
export interface SourceGeometry {
	lineCount(): number;
	lineTop(line: number): number;
	lineBottom(line: number): number;
	/** The line at scroll offset `y` (clamped to the document). */
	lineAt(y: number): number;
	/** Heights of lines that just came into view may still be guesses: look again soon. */
	measure?(): void;
}

/** Props of either source editor (textarea or CodeMirror). */
export interface SourceEditorProps {
	/** The element that scrolls the source (the editor itself does not). */
	scroller: RefObject<HTMLDivElement | null>;
	/** Filled with the editor's geometry while it is mounted. */
	geometry?: { current: SourceGeometry | null };
	/** `geometry` is there; CodeMirror comes later than the view around it. */
	onReady?(): void;
	lineNumbers?: boolean;
	/** Inclusive [from, to] line range to highlight (split-view cursor sync). */
	activeLines?: [number, number] | null;
	onCaretLine?(line: number): void;
}

/**
 * The selection of the last unmounted source editor, kept while the
 * document revision stays the same: source and split each mount their own
 * editor, and switching between them keeps the selection.
 */
export const sourceSelections = new WeakMap<
	EditorStore,
	{ revision: number; anchor: number; head: number }
>();
