/**
 * What Tab and Enter do in the Markdown source, as plain text functions
 * shared by the textarea and CodeMirror editors.
 */

/** Indent (or, with `outdent`, unindent) every line of `chunk` by `unit`. */
export function shiftLines(chunk: string, outdent: boolean, unit = "  ") {
	return outdent
		? chunk.replace(
				new RegExp(`^(?:${unit}|\\t| {1,${unit.length}})`, "gm"),
				"",
			)
		: chunk.replace(/^/gm, unit);
}

/**
 * Enter keeps the indentation of the line, one unit more after `{ [ ( :`.
 * `before` is the line's text before the caret. Returns the text to insert,
 * or null when the line has no indentation to keep.
 */
export function indentOnEnter(before: string, unit = "  "): string | null {
	const indent = before.match(/^[\t ]*/)?.[0] ?? "";
	const extra = /[{[(:]$/.test(before.trimEnd()) ? unit : "";
	return indent || extra ? `\n${indent}${extra}` : null;
}

/**
 * Enter at the end of a list item or quote line: the text to insert to
 * continue it, or `clear` for an empty item (Enter ends the list), or null
 * outside lists and quotes. `before` is the line's text before the caret.
 */
export function continueListOnEnter(
	before: string,
): { insert: string } | "clear" | null {
	const m = before.match(/^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/);
	if (m) {
		if (!m[7].trim() && !m[6]?.trim()) return "clear";
		const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
		const task = m[6] ? "[ ] " : "";
		return { insert: `\n${m[1]}${marker}${m[5]}${task}` };
	}
	const q = before.match(/^(\s*(?:>\s?)+)(.*)$/);
	if (q) {
		if (!q[2].trim()) return "clear";
		return { insert: `\n${q[1].trimEnd()} ` };
	}
	return null;
}
