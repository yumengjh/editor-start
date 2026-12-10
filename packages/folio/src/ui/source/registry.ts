/**
 * The mounted source editor (textarea or CodeMirror), seen through a small
 * interface so toolbar commands work with either. This module is part of the
 * main bundle (the toolbar uses it): keep it free of editor code.
 */
import type { EditorStore } from "../../store/store";

/**
 * Text access around the selection and range replacement. Offsets are
 * UTF-16 positions in the source text. Implementations read only the parts
 * asked for, never the whole text.
 */
export interface SourceTextEditor {
	/** The selection; `start <= end`. */
	selection(): { start: number; end: number };
	/** Length of the whole text. */
	length(): number;
	slice(from: number, to: number): string;
	/** Start of the line containing `pos`. */
	lineStart(pos: number): number;
	/** End of the line containing `pos` (before its line break). */
	lineEnd(pos: number): number;
	/** Replace a range as one undoable edit; focuses the editor. */
	replace(from: number, to: number, text: string): void;
	select(start: number, end: number): void;
	focus(): void;
}

interface Entry {
	editor?: SourceTextEditor;
	listeners: Set<() => void>;
}

const entries = new WeakMap<EditorStore, Entry>();

function entry(store: EditorStore): Entry {
	let e = entries.get(store);
	if (!e) {
		e = { listeners: new Set() };
		entries.set(store, e);
	}
	return e;
}

/** Register the mounted source editor; returns the unregister function. */
export function setSourceEditor(
	store: EditorStore,
	editor: SourceTextEditor,
): () => void {
	const e = entry(store);
	e.editor = editor;
	return () => {
		if (e.editor === editor) e.editor = undefined;
	};
}

export function getSourceEditor(
	store: EditorStore,
): SourceTextEditor | undefined {
	return entries.get(store)?.editor;
}

/**
 * Editors whose selection is not visible to `selectionchange` listeners in
 * time (CodeMirror reads the DOM selection itself) report changes here.
 */
export function notifySourceSelection(store: EditorStore) {
	for (const listener of entries.get(store)?.listeners ?? []) listener();
}

export function onSourceSelection(
	store: EditorStore,
	listener: () => void,
): () => void {
	const e = entry(store);
	e.listeners.add(listener);
	return () => {
		e.listeners.delete(listener);
	};
}
