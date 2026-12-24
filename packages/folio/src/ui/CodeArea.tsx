import {
	type KeyboardEvent,
	memo,
	type Ref,
	type SyntheticEvent,
	type UIEvent,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import type { LineColor } from "../code/marks";
import type { SourceEdit } from "../source";

interface CodeAreaProps {
	value: string;
	onChange(value: string, edit?: SourceEdit): void;
	trackEdits?: boolean;
	/** Returns one HTML string per line. */
	highlight(value: string): string[];
	textareaRef?: Ref<HTMLTextAreaElement>;
	layerRef?: Ref<HTMLDivElement>;
	className?: string;
	placeholder?: string;
	readOnly?: boolean;
	lineNumbers?: boolean;
	/** Inclusive [from, to] line range to highlight (split-view cursor sync). */
	activeLines?: [number, number] | null;
	/** The background of each line. */
	lineColors?: ReadonlyArray<LineColor | undefined>;
	onKeyDown?(e: KeyboardEvent<HTMLTextAreaElement>): void;
	onSelect?(e: SyntheticEvent<HTMLTextAreaElement>): void;
	onFocus?(): void;
	onBlur?(): void;
	onScroll?(e: UIEvent<HTMLTextAreaElement>): void;
	ariaLabel?: string;
}

interface TextareaEdit {
	length: number;
	from: number;
	to: number;
	inputType: string;
}

function textareaSplice(
	before: TextareaEdit,
	value: string,
): SourceEdit | undefined {
	let { from, to } = before;
	const removed = before.length - value.length;
	if (from === to && removed > 0 && before.inputType.startsWith("delete")) {
		if (before.inputType.endsWith("Backward")) from -= removed;
		if (before.inputType.endsWith("Forward")) to += removed;
	}
	const insertEnd = value.length - (before.length - to);
	if (from < 0 || to > before.length || insertEnd < from) return;
	return { from, to, insert: value.slice(from, insertEnd) };
}

function CodeAreaImpl(props: CodeAreaProps) {
	const { value, highlight, activeLines, trackEdits } = props;
	const area = useRef<HTMLDivElement>(null);
	const beforeEdit = useRef<TextareaEdit | null>(null);

	useLayoutEffect(() => {
		const element = area.current;
		if (!trackEdits || !element) return;
		// Use the browser event for deletion and composition as well as text insertion.
		const captureEdit = (event: InputEvent) => {
			const ta = event.target;
			if (!(ta instanceof HTMLTextAreaElement)) return;
			beforeEdit.current = {
				length: ta.value.length,
				from: ta.selectionStart,
				to: ta.selectionEnd,
				inputType: event.inputType,
			};
		};
		element.addEventListener("beforeinput", captureEdit);
		return () => {
			element.removeEventListener("beforeinput", captureEdit);
			beforeEdit.current = null;
		};
	}, [trackEdits]);
	const lines = useMemo(() => highlight(value), [value, highlight]);
	return (
		<div
			ref={area}
			className={`fo-code-area${props.lineNumbers ? " with-numbers" : ""} ${props.className ?? ""}`}
		>
			<div
				className="fo-code-area-layer"
				aria-hidden="true"
				ref={props.layerRef}
			>
				{lines.map((html, i) => (
					<div
						// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
						key={i}
						className={
							activeLines && i >= activeLines[0] && i <= activeLines[1]
								? "fo-ln active"
								: "fo-ln"
						}
						data-n={i + 1}
						data-line-color={props.lineColors?.[i]}
						// An empty line keeps its height with a zero-width space (escaped so
						// editors cannot corrupt it into a visible character).
						// biome-ignore lint/security/noDangerouslySetInnerHtml: output of our own escaping highlighter
						dangerouslySetInnerHTML={{ __html: html || "\u200b" }}
					/>
				))}
			</div>
			<textarea
				ref={props.textareaRef}
				className="fo-code-area-input"
				rows={1}
				value={value}
				onChange={(e) => {
					const next = e.currentTarget.value;
					const before = beforeEdit.current;
					beforeEdit.current = null;
					const event = e.nativeEvent;
					const edit =
						before &&
						event instanceof InputEvent &&
						event.inputType === before.inputType &&
						!before.inputType.startsWith("history")
							? textareaSplice(before, next)
							: undefined;
					props.onChange(next, edit);
				}}
				onKeyDown={props.onKeyDown}
				onSelect={props.onSelect}
				onFocus={props.onFocus}
				onBlur={props.onBlur}
				onScroll={props.onScroll}
				placeholder={props.placeholder}
				readOnly={props.readOnly}
				spellCheck={false}
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				aria-label={props.ariaLabel}
			/>
		</div>
	);
}

export const CodeArea = memo(CodeAreaImpl);

/** Insert text through the browser so the textarea's native undo still works. */
export function insertAtCaret(ta: HTMLTextAreaElement, text: string) {
	ta.focus();
	if (!document.execCommand("insertText", false, text)) {
		ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
		ta.dispatchEvent(new Event("input", { bubbles: true }));
	}
}

/** Indent or outdent the selected lines; at a caret, insert one unit. */
export function indentCode(
	ta: HTMLTextAreaElement,
	delta: 1 | -1,
	unit = "  ",
) {
	const { selectionStart: s, selectionEnd: end, value } = ta;
	if (delta > 0 && s === end) {
		insertAtCaret(ta, unit);
		return;
	}
	const lineStart = value.lastIndexOf("\n", s - 1) + 1;
	const blockEnd = value.indexOf(
		"\n",
		end - (end > s && value[end - 1] === "\n" ? 1 : 0),
	);
	const stop = blockEnd === -1 ? value.length : blockEnd;
	const chunk = value.slice(lineStart, stop);
	const changed =
		delta < 0
			? chunk.replace(
					new RegExp(`^(?:${unit}|\\t| {1,${unit.length}})`, "gm"),
					"",
				)
			: chunk.replace(/^/gm, unit);
	ta.setSelectionRange(lineStart, stop);
	insertAtCaret(ta, changed);
	ta.setSelectionRange(lineStart, lineStart + changed.length);
}

/** Tab / Shift+Tab indentation and auto-indent on Enter. Returns true if handled. */
export function handleIndentKeys(
	e: KeyboardEvent<HTMLTextAreaElement>,
	unit = "  ",
): boolean {
	if (e.nativeEvent.isComposing || e.keyCode === 229) return false;
	const ta = e.currentTarget;
	const { selectionStart: s, value } = ta;
	if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
		e.preventDefault();
		indentCode(ta, e.shiftKey ? -1 : 1, unit);
		return true;
	}
	if (
		e.key === "Enter" &&
		!e.shiftKey &&
		!e.metaKey &&
		!e.ctrlKey &&
		!e.altKey
	) {
		const lineStart = value.lastIndexOf("\n", s - 1) + 1;
		const indent = value.slice(lineStart, s).match(/^[\t ]*/)?.[0] ?? "";
		const extra = /[{[(:]$/.test(value.slice(lineStart, s).trimEnd())
			? unit
			: "";
		if (!indent && !extra) return false;
		e.preventDefault();
		const closes = extra && /[}\])]/.test(value[ta.selectionEnd] ?? "");
		insertAtCaret(ta, `\n${indent}${extra}`);
		if (closes) {
			// Between two brackets: the closing one gets a line of its own.
			const caret = ta.selectionStart;
			insertAtCaret(ta, `\n${indent}`);
			ta.setSelectionRange(caret, caret);
		}
		return true;
	}
	return false;
}
