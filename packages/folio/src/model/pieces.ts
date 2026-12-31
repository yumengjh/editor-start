/**
 * One thing in the middle of a text that is not written letter by letter, such
 * as a formula: it is drawn by whoever adds it, and the caret steps over it.
 *
 * In the document it is a run like any other. Its text is the source of what is
 * drawn, and a mark of its own says what it is, so that searching, counting,
 * undo and syncing need to know nothing of it, and an editor without the plugin
 * shows the source.
 */
import { MARK_ORDER } from "./inline";
import type { MarkKey, Marks } from "./types";

/** How it is written, read and drawn: for the whole page, and without a DOM. */
export interface InlinePiece {
	/** In `run.marks`, e.g. "x-math". */
	key: `x-${string}`;
	/** The characters that it can begin with in Markdown, e.g. "$". */
	starts: string;
	/**
	 * What begins at `src[at]`, and where it is over; null: it is only text. Text
	 * that would be read as one is written with a backslash before it.
	 */
	read(src: string, at: number): { text: string; end: number } | null;
	/** To Markdown. `before` and `after` are the characters beside it, or "". */
	write(text: string, beside: { before: string; after: string }): string;
	/**
	 * What is seen: the same in the editor, the preview and the renderer. Escape
	 * what is written in it. Without it the source is shown.
	 */
	view?(text: string): string;
	/** For the clipboard and files, where your stylesheet is not. Default: `view`. */
	html?(text: string): string;
	/** As `BlockSchema.wrong`: for an agent that writes one that cannot be drawn. */
	wrong?(text: string): string | undefined;
	/** Its source, if this element of a pasted page is one. */
	fromHtml?(element: Element): string | null;
}

const pieces = new Map<string, InlinePiece>();
/** By what they begin with. */
const starting = new Map<string, InlinePiece[]>();

export function addPiece(piece: InlinePiece) {
	pieces.set(piece.key, piece);
	const key = piece.key as string as MarkKey;
	// Inside all others: a formula in a bold text is still one formula.
	if (!MARK_ORDER.includes(key)) MARK_ORDER.push(key);
	starting.clear();
	for (const each of pieces.values())
		for (const char of each.starts)
			starting.set(char, [...(starting.get(char) ?? []), each]);
}

export const pieceNamed = (key: string | null | undefined) =>
	key ? pieces.get(key) : undefined;

/** What a run with these marks is one of. */
export function pieceOf(marks?: Marks): InlinePiece | undefined {
	if (!marks || !pieces.size) return undefined;
	for (const piece of pieces.values())
		if ((marks as Record<string, unknown>)[piece.key]) return piece;
	return undefined;
}

/** For text beside one, or in its place. */
export function withoutPiece<M extends Marks | undefined>(marks: M): M {
	const piece = pieceOf(marks);
	if (!piece) return marks;
	const { [piece.key]: _, ...rest } = marks as Record<string, unknown>;
	return rest as unknown as M;
}

export function readPiece(src: string, at: number) {
	for (const piece of starting.get(src[at]) ?? []) {
		const found = piece.read(src, at);
		if (found?.text && found.end > at) return { ...found, piece };
	}
	return null;
}

/** Where a plain text has something that would be read as one. */
export function readAsPieces(text: string): number[] {
	const out: number[] = [];
	if (!starting.size) return out;
	for (let at = 0; at < text.length; at++)
		// A backslash is always written as two.
		if (text[at] !== "\\" && starting.has(text[at]) && readPiece(text, at))
			out.push(at);
	return out;
}

/** Whether Markdown has any in it. */
export function hasPieces(src: string): boolean {
	for (let at = 0; at < src.length; at++)
		if (starting.has(src[at]) && readPiece(src, at)) return true;
	return false;
}

/** The source of a pasted element that is one. */
export function pieceFrom(element: Element) {
	for (const piece of pieces.values()) {
		const text = piece.fromHtml?.(element);
		if (text) return { piece, text };
	}
	return null;
}
