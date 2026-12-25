/**
 * The source editor for large documents: CodeMirror 6, which renders only
 * the lines near the viewport. Loaded as its own chunk (see `SourceViews`),
 * so small documents and the WYSIWYG view never download CodeMirror.
 *
 * The store stays the owner of the document. Edits go to the store as
 * incremental source edits (`applySourceEdits`); changes from elsewhere (the split
 * view's block editor, undo, sync, toolbar) come back the same way. Undo and
 * redo are the store's: CodeMirror keeps no history of its own.
 */
import {
	Annotation,
	ChangeSet,
	EditorSelection,
	EditorState,
	type Extension,
	Prec,
} from "@codemirror/state";
import {
	type Command,
	EditorView,
	type KeyBinding,
	keymap,
	lineNumbers,
	placeholder,
	type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef } from "react";
import { scrollRoom } from "../../dom/scrollRoom";
import type { SourceEdit } from "../../source";
import { useRuntime } from "../context";
import { setViewHandle } from "../viewHandles";
import { diffText } from "./diff";
import { embeddedFolds } from "./folds";
import { markdownHighlighter, setActiveLines } from "./highlighter";
import { continueListOnEnter, indentOnEnter, shiftLines } from "./keys";
import {
	notifySourceSelection,
	type SourceTextEditor,
	setSourceEditor,
} from "./registry";
import { standardKeys } from "./standardKeys";
import { type SourceEditorProps, sourceSelections } from "./types";

/** Marks transactions that bring the store's changes into the editor. */
const fromStore = Annotation.define<boolean>();

const INDENT = "  ";

const tab =
	(outdent: boolean): Command =>
	(view) => {
		const { state } = view;
		if (state.readOnly) return false;
		const sel = state.selection.main;
		if (!outdent && sel.empty) {
			view.dispatch(state.replaceSelection(INDENT), {
				scrollIntoView: true,
				userEvent: "input.indent",
			});
			return true;
		}
		const doc = state.doc;
		const first = doc.lineAt(sel.from);
		const endPos =
			sel.to > sel.from && doc.sliceString(sel.to - 1, sel.to) === "\n"
				? sel.to - 1
				: sel.to;
		const last = doc.lineAt(endPos);
		const chunk = doc.sliceString(first.from, last.to);
		const changed = shiftLines(chunk, outdent, INDENT);
		view.dispatch({
			changes:
				changed === chunk
					? undefined
					: { from: first.from, to: last.to, insert: changed },
			selection: EditorSelection.range(first.from, first.from + changed.length),
			userEvent: "input.indent",
		});
		return true;
	};

/** Enter: keep the indentation, continue lists and quotes. */
const enter: Command = (view) => {
	const { state } = view;
	if (state.readOnly) return false;
	const sel = state.selection.main;
	const line = state.doc.lineAt(sel.from);
	const before = state.doc.sliceString(line.from, sel.from);
	const spec = { scrollIntoView: true, userEvent: "input" };
	const indent = indentOnEnter(before, INDENT);
	if (indent !== null) {
		view.dispatch(state.replaceSelection(indent), spec);
		return true;
	}
	const list = sel.empty ? continueListOnEnter(before) : null;
	if (list === "clear")
		view.dispatch({ changes: { from: line.from, to: sel.from } }, spec);
	else view.dispatch(state.replaceSelection(list ? list.insert : "\n"), spec);
	return true;
};

const newline: Command = (view) => {
	if (view.state.readOnly) return false;
	view.dispatch(view.state.replaceSelection("\n"), {
		scrollIntoView: true,
		userEvent: "input",
	});
	return true;
};

/**
 * Where the caret goes after an undo or redo: the end of what the edit
 * really changed, ignoring text it removes and puts back unchanged.
 */
function changedEnd(removed: string, edit: SourceEdit): number {
	const { insert } = edit;
	let suffix = 0;
	const max = Math.min(removed.length, insert.length);
	while (
		suffix < max &&
		removed[removed.length - 1 - suffix] === insert[insert.length - 1 - suffix]
	)
		suffix++;
	return edit.from + insert.length - suffix;
}

/** The editor's changes as sequential source edits. */
function toEdits(update: ViewUpdate): SourceEdit[] {
	const edits: SourceEdit[] = [];
	// Offsets in the new text are the old ones after the earlier edits.
	update.changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
		edits.push({
			from: fromB,
			to: fromB + (toA - fromA),
			insert: inserted.toString(),
		});
	});
	return edits;
}

export default function CmSource({
	scroller,
	geometry,
	onReady,
	lineNumbers: numbered,
	activeLines,
	onCaretLine,
}: SourceEditorProps) {
	const { store, t, options } = useRuntime();
	const host = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const caret = useRef(onCaretLine);
	caret.current = onCaretLine;
	const ready = useRef(onReady);
	ready.current = onReady;
	const initialActive = useRef(activeLines);
	const readOnly = Boolean(options.readOnly);
	const placeholderText = t("source.placeholder");
	const label = t("modes.source");

	useLayoutEffect(() => {
		const parent = host.current;
		if (!parent) return;
		let version = store.getSourceVersion();
		const text = store.getSourceMarkdown();
		const saved = sourceSelections.get(store);
		const selection =
			saved?.revision === store.state.revision &&
			Math.max(saved.anchor, saved.head) <= text.length
				? EditorSelection.single(saved.anchor, saved.head)
				: undefined;
		/** Inside our own `apply`: the store's notifications are our edit. */
		let applying = false;
		/** Inside a store undo / redo started here: move the caret to it. */
		let undoing = false;
		/** The caret line last reported to `onCaretLine`. */
		let caretLine = -1;
		let view: EditorView;

		/** Bring the editor up to the store's current text. */
		const sync = () => {
			if (applying || !view) return;
			const current = store.getSourceVersion();
			if (current === version) return;
			const edits = store.sourceChangesSince(version);
			if (!edits) {
				reload();
				return;
			}
			version = current;
			if (!edits.length) return;
			let doc = view.state.doc;
			let changes = ChangeSet.empty(doc.length);
			let caretAt = 0;
			for (const edit of edits) {
				const change = ChangeSet.of(edit, doc.length, "\n");
				if (undoing)
					caretAt = changedEnd(doc.sliceString(edit.from, edit.to), edit);
				doc = change.apply(doc);
				changes = changes.compose(change);
			}
			view.dispatch({
				changes,
				selection: undoing ? EditorSelection.cursor(caretAt) : undefined,
				annotations: fromStore.of(true),
				scrollIntoView: undoing,
			});
		};

		/** The store could not say what changed: replace the differing part. */
		const reload = () => {
			const next = store.getSourceMarkdown();
			version = store.getSourceVersion();
			const [edit] = diffText(view.state.doc.toString(), next);
			if (edit)
				view.dispatch({ changes: edit, annotations: fromStore.of(true) });
		};

		const onUpdate = (update: ViewUpdate) => {
			if (
				update.docChanged &&
				!update.transactions.some((tr) => tr.annotation(fromStore))
			) {
				applying = true;
				let next: number | null;
				try {
					next = store.applySourceEdits(version, toEdits(update));
				} finally {
					applying = false;
				}
				// Stale: the store changed under us. Catch up after this update.
				if (next === null) queueMicrotask(reload);
				else {
					version = next;
					if (store.getSourceVersion() !== next) queueMicrotask(sync);
				}
			}
			if (update.selectionSet && update.view.hasFocus) {
				const head = update.state.selection.main.head;
				const line = update.state.doc.lineAt(head).number - 1;
				// Typing along a line does not reveal its block again on every
				// key; moving to another line or clicking does.
				if (
					line !== caretLine ||
					update.transactions.some((tr) => tr.isUserEvent("select.pointer"))
				) {
					caretLine = line;
					caret.current?.(line);
				}
			}
			if (update.selectionSet || update.docChanged || update.focusChanged)
				notifySourceSelection(store);
		};

		const history =
			(redo: boolean): Command =>
			(v) => {
				if (v.state.readOnly) return true;
				undoing = true;
				try {
					if (redo) store.redo();
					else store.undo();
				} finally {
					undoing = false;
				}
				return true;
			};

		const bindings: KeyBinding[] = [
			{ key: "Mod-z", run: history(false), preventDefault: true },
			{ key: "Mod-Shift-z", run: history(true), preventDefault: true },
			{ key: "Mod-y", run: history(true), preventDefault: true },
			{ key: "Tab", run: tab(false), shift: tab(true) },
			{ key: "Enter", run: enter, shift: newline },
		];
		const extensions: Extension[] = [
			EditorState.lineSeparator.of("\n"),
			EditorState.readOnly.of(readOnly),
			EditorView.lineWrapping,
			EditorView.scrollMargins.of((editor) => {
				const scroller = editor.dom.closest("[data-scroller]");
				return scroller && scrollRoom(scroller);
			}),
			EditorView.contentAttributes.of({
				"aria-label": label,
				spellcheck: "false",
				autocapitalize: "off",
				autocorrect: "off",
			}),
			placeholder(placeholderText),
			markdownHighlighter,
			embeddedFolds,
			Prec.high(keymap.of(bindings)),
			keymap.of(standardKeys),
			EditorView.updateListener.of(onUpdate),
		];
		if (numbered) extensions.push(lineNumbers());
		view = new EditorView({
			parent,
			state: EditorState.create({ doc: text, selection, extensions }),
		});
		viewRef.current = view;
		if (initialActive.current)
			view.dispatch({ effects: setActiveLines.of(initialActive.current) });

		const offSource = store.subscribeSource(sync);
		const lineFrom = (line: number) => {
			const doc = view.state.doc;
			return doc.line(Math.min(Math.max(line, 0), doc.lines - 1) + 1).from;
		};
		/** Scroll offset of the document's top inside the scroller. */
		const origin = () => {
			const s = scroller.current;
			return s
				? view.documentTop - s.getBoundingClientRect().top + s.scrollTop
				: 0;
		};
		if (geometry) {
			geometry.current = {
				lineCount: () => view.state.doc.lines,
				measure: () => view.requestMeasure(),
				lineTop: (line) => origin() + view.lineBlockAt(lineFrom(line)).top,
				lineBottom: (line) =>
					origin() + view.lineBlockAt(lineFrom(line)).bottom,
				lineAt: (y) =>
					view.state.doc.lineAt(view.lineBlockAtHeight(y - origin()).from)
						.number - 1,
			};
		}
		ready.current?.();
		// The heights of its lines are a guess until it has measured them.
		const measured = requestAnimationFrame(() => ready.current?.());
		const offHandle = setViewHandle(store, "source", {
			scrollToLine(line) {
				view.dispatch({
					effects: EditorView.scrollIntoView(lineFrom(line), {
						y: "start",
						yMargin: 24,
					}),
				});
			},
		});
		const clamp = (pos: number) =>
			Math.min(Math.max(pos, 0), view.state.doc.length);
		const editor: SourceTextEditor = {
			selection() {
				const main = view.state.selection.main;
				return { start: main.from, end: main.to };
			},
			length: () => view.state.doc.length,
			slice: (from, to) => view.state.doc.sliceString(clamp(from), clamp(to)),
			lineStart: (pos) => view.state.doc.lineAt(clamp(pos)).from,
			lineEnd: (pos) => view.state.doc.lineAt(clamp(pos)).to,
			replace(from, to, insert) {
				view.focus();
				view.dispatch({
					changes: { from: clamp(from), to: clamp(to), insert },
					scrollIntoView: true,
					userEvent: "input.format",
				});
			},
			select(start, end) {
				view.dispatch({
					selection: EditorSelection.range(clamp(start), clamp(end)),
					scrollIntoView: true,
				});
			},
			focus: () => view.focus(),
		};
		const offEditor = setSourceEditor(store, editor);

		return () => {
			cancelAnimationFrame(measured);
			offSource();
			offHandle();
			offEditor();
			if (geometry) geometry.current = null;
			const main = view.state.selection.main;
			sourceSelections.set(store, {
				revision: store.state.revision,
				anchor: main.anchor,
				head: main.head,
			});
			viewRef.current = null;
			view.destroy();
		};
	}, [store, scroller, geometry, numbered, readOnly, placeholderText, label]);

	useEffect(() => {
		viewRef.current?.dispatch({
			effects: setActiveLines.of(activeLines ?? null),
		});
	}, [activeLines]);

	return <div ref={host} className="fo-md-source fo-cm-source" />;
}
