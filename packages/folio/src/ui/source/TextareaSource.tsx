import {
	type KeyboardEvent,
	useCallback,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import { relativeTop } from "../../dom/blockGeometry";
import { scrollRoom } from "../../dom/scrollRoom";
import type { SourceEdit } from "../../source";
import { CodeArea, handleIndentKeys, insertAtCaret } from "../CodeArea";
import { useRuntime } from "../context";
import { highlightMarkdown } from "../highlight";
import { setViewHandle } from "../viewHandles";
import { continueListOnEnter } from "./keys";
import { type SourceTextEditor, setSourceEditor } from "./registry";
import { type SourceEditorProps, sourceSelections } from "./types";

/** The toolbar's view of a textarea. */
function textareaEditor(ta: HTMLTextAreaElement): SourceTextEditor {
	return {
		selection: () => ({ start: ta.selectionStart, end: ta.selectionEnd }),
		length: () => ta.value.length,
		slice: (from, to) => ta.value.slice(Math.max(0, from), Math.max(0, to)),
		lineStart: (pos) =>
			pos <= 0 ? 0 : ta.value.lastIndexOf("\n", pos - 1) + 1,
		lineEnd: (pos) => {
			const nl = ta.value.indexOf("\n", pos);
			return nl === -1 ? ta.value.length : nl;
		},
		replace(from, to, text) {
			ta.focus();
			ta.setSelectionRange(from, to);
			insertAtCaret(ta, text);
		},
		select: (start, end) => ta.setSelectionRange(start, end),
		focus: () => ta.focus(),
	};
}

/** Enter inside a Markdown list item continues the list (empty item ends it). */
function continueList(e: KeyboardEvent<HTMLTextAreaElement>) {
	if (
		e.shiftKey ||
		e.metaKey ||
		e.ctrlKey ||
		e.altKey ||
		e.nativeEvent.isComposing
	)
		return;
	const ta = e.currentTarget;
	const { selectionStart: s, value } = ta;
	if (s !== ta.selectionEnd) return;
	const lineStart = value.lastIndexOf("\n", s - 1) + 1;
	const action = continueListOnEnter(value.slice(lineStart, s));
	if (!action) return;
	e.preventDefault();
	if (action === "clear") {
		ta.setSelectionRange(lineStart, s);
		document.execCommand("insertText", false, "");
	} else document.execCommand("insertText", false, action.insert);
}

const highlight = (v: string) => highlightMarkdown(v);

/**
 * The plain source editor: a textarea over a highlighted copy of the text,
 * one element per line. Used for small documents.
 */
export function TextareaSource({
	scroller,
	geometry,
	onReady,
	lineNumbers,
	activeLines,
	onCaretLine,
}: SourceEditorProps) {
	const { store, t, options } = useRuntime();
	const markdown = useSyncExternalStore(
		store.subscribeSource,
		store.getSourceMarkdown,
		store.getSourceMarkdown,
	);
	const textarea = useRef<HTMLTextAreaElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const ready = useRef(onReady);
	ready.current = onReady;

	useLayoutEffect(() => {
		const input = textarea.current;
		if (!input) return;
		const saved = sourceSelections.get(store);
		if (saved?.revision === store.state.revision) {
			input.setSelectionRange(
				Math.min(saved.anchor, saved.head),
				Math.max(saved.anchor, saved.head),
				saved.anchor > saved.head ? "backward" : "forward",
			);
		}
		const lines = () => layer.current?.children;
		const lineTop = (line: number) => {
			const el = lines()?.[line];
			const s = scroller.current;
			return el && s ? relativeTop(el, s) : 0;
		};
		const lineBottom = (line: number) => {
			const el = lines()?.[line];
			return el ? lineTop(line) + el.getBoundingClientRect().height : 0;
		};
		if (geometry) {
			geometry.current = {
				lineCount: () => lines()?.length ?? 0,
				lineTop,
				lineBottom,
				lineAt(y) {
					const count = lines()?.length ?? 0;
					let lo = 0;
					let hi = count;
					while (lo < hi) {
						const mid = (lo + hi) >>> 1;
						if (lineTop(mid) <= y) lo = mid + 1;
						else hi = mid;
					}
					return Math.max(0, lo - 1);
				},
			};
		}
		ready.current?.();
		const offEditor = setSourceEditor(store, textareaEditor(input));
		const offHandle = setViewHandle(store, "source", {
			scrollToLine(line) {
				const s = scroller.current;
				if (s && lines()?.[line])
					s.scrollTo({
						top: lineTop(line) - scrollRoom(s).top - 24,
						behavior: "smooth",
					});
			},
		});
		return () => {
			offEditor();
			offHandle();
			if (geometry) geometry.current = null;
			// Source and split each mount an editor. Keep the range while its
			// document revision still matches, without taking focus from the header.
			const backward = input.selectionDirection === "backward";
			sourceSelections.set(store, {
				revision: store.state.revision,
				anchor: backward ? input.selectionEnd : input.selectionStart,
				head: backward ? input.selectionStart : input.selectionEnd,
			});
		};
	}, [store, scroller, geometry]);

	const onChange = useCallback(
		(value: string, edit?: SourceEdit) =>
			store.setFromSource(value, "source", edit),
		[store],
	);

	return (
		<CodeArea
			className="fo-md-source"
			value={markdown}
			onChange={onChange}
			trackEdits
			highlight={highlight}
			textareaRef={textarea}
			layerRef={layer}
			lineNumbers={lineNumbers}
			activeLines={activeLines}
			readOnly={options.readOnly}
			placeholder={t("source.placeholder")}
			ariaLabel={t("modes.source")}
			onKeyDown={(e) => {
				if (!handleIndentKeys(e) && e.key === "Enter") continueList(e);
			}}
			onSelect={(e) => {
				const ta = e.currentTarget;
				onCaretLine?.(
					ta.value.slice(0, ta.selectionStart).split("\n").length - 1,
				);
			}}
		/>
	);
}
