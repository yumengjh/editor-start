import {
	type KeyboardEvent,
	memo,
	type Ref,
	type SyntheticEvent,
	type UIEvent,
	useMemo,
} from "react";

interface CodeAreaProps {
	value: string;
	onChange(value: string): void;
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
	onKeyDown?(e: KeyboardEvent<HTMLTextAreaElement>): void;
	onSelect?(e: SyntheticEvent<HTMLTextAreaElement>): void;
	onFocus?(): void;
	onBlur?(): void;
	onScroll?(e: UIEvent<HTMLTextAreaElement>): void;
	ariaLabel?: string;
}

function CodeAreaImpl(props: CodeAreaProps) {
	const { value, highlight, activeLines } = props;
	const lines = useMemo(() => highlight(value), [value, highlight]);
	return (
		<div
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
						// biome-ignore lint/security/noDangerouslySetInnerHtml: output of our own escaping highlighter
						dangerouslySetInnerHTML={{ __html: html || "​" }}
					/>
				))}
			</div>
			<textarea
				ref={props.textareaRef}
				className="fo-code-area-input"
				rows={1}
				value={value}
				onChange={(e) => props.onChange(e.target.value)}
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

/** Tab / Shift+Tab indentation and auto-indent on Enter. Returns true if handled. */
export function handleIndentKeys(
	e: KeyboardEvent<HTMLTextAreaElement>,
	unit = "  ",
): boolean {
	const ta = e.currentTarget;
	const { selectionStart: s, selectionEnd: end, value } = ta;
	if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
		e.preventDefault();
		const lineStart = value.lastIndexOf("\n", s - 1) + 1;
		if (!e.shiftKey && s === end) {
			insertAtCaret(ta, unit);
			return true;
		}
		const blockEnd = value.indexOf(
			"\n",
			end - (end > s && value[end - 1] === "\n" ? 1 : 0),
		);
		const stop = blockEnd === -1 ? value.length : blockEnd;
		const chunk = value.slice(lineStart, stop);
		const changed = e.shiftKey
			? chunk.replace(
					new RegExp(`^(?:${unit}|\\t| {1,${unit.length}})`, "gm"),
					"",
				)
			: chunk.replace(/^/gm, unit);
		ta.setSelectionRange(lineStart, stop);
		insertAtCaret(ta, changed);
		ta.setSelectionRange(lineStart, lineStart + changed.length);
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
		insertAtCaret(ta, `\n${indent}${extra}`);
		return true;
	}
	return false;
}
