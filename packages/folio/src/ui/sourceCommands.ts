/**
 * Formatting commands for the Markdown source textarea. Edits go through
 * `insertAtCaret` (execCommand) so the textarea's native undo keeps working.
 */
import { insertAtCaret } from "./CodeArea";

const BLOCK_PREFIX =
	/^(\s*)(#{1,6}\s+|>\s?(\[![A-Za-z]+\]\s*)?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

function replaceRange(
	ta: HTMLTextAreaElement,
	start: number,
	end: number,
	text: string,
) {
	ta.focus();
	ta.setSelectionRange(start, end);
	insertAtCaret(ta, text);
}

/** Toggle inline delimiters around the selection, e.g. `**`. */
export function wrapSelection(
	ta: HTMLTextAreaElement,
	before: string,
	after = before,
	placeholder = "",
) {
	const { selectionStart: s, selectionEnd: e, value } = ta;
	const selected = value.slice(s, e);
	// Already wrapped (markers outside the selection): unwrap.
	if (
		value.slice(s - before.length, s) === before &&
		value.slice(e, e + after.length) === after
	) {
		replaceRange(ta, s - before.length, e + after.length, selected);
		ta.setSelectionRange(s - before.length, e - before.length);
		return;
	}
	// Markers included in the selection: unwrap.
	if (
		selected.length >= before.length + after.length &&
		selected.startsWith(before) &&
		selected.endsWith(after)
	) {
		const inner = selected.slice(before.length, selected.length - after.length);
		replaceRange(ta, s, e, inner);
		ta.setSelectionRange(s, s + inner.length);
		return;
	}
	const text = selected || placeholder;
	replaceRange(ta, s, e, before + text + after);
	ta.setSelectionRange(s + before.length, s + before.length + text.length);
}

export function insertLink(ta: HTMLTextAreaElement, placeholder: string) {
	const { selectionStart: s, selectionEnd: e, value } = ta;
	const text = value.slice(s, e) || placeholder;
	const url = /^https?:\/\/\S+$/.test(text) ? text : "https://";
	const label = url === text ? placeholder : text;
	replaceRange(ta, s, e, `[${label}](${url})`);
	const urlStart = s + label.length + 3;
	ta.setSelectionRange(urlStart, urlStart + url.length);
}

function selectedLines(ta: HTMLTextAreaElement) {
	const { selectionStart: s, selectionEnd: e, value } = ta;
	const start = value.lastIndexOf("\n", s - 1) + 1;
	let end = value.indexOf("\n", e > s && value[e - 1] === "\n" ? e - 1 : e);
	if (end === -1) end = value.length;
	return { start, end, lines: value.slice(start, end).split("\n") };
}

/**
 * Give every selected line a block prefix (`# `, `- `, `> `…). When all
 * lines already carry exactly that prefix, remove it instead.
 */
export function setLinePrefix(
	ta: HTMLTextAreaElement,
	prefix: string | ((i: number) => string),
) {
	const { start, end, lines } = selectedLines(ta);
	const make = typeof prefix === "function" ? prefix : () => prefix;
	const kind = (p: string) => p.trim().replace(/\d+/, "1");
	const target = kind(make(0));
	const all =
		target !== "" &&
		lines.every((l) => {
			const m = l.match(BLOCK_PREFIX);
			return m?.[2] && kind(m[2]) === target;
		});
	let n = 0;
	const next = lines.map((line) => {
		const m = line.match(BLOCK_PREFIX);
		const indent = m?.[1] ?? "";
		const rest = line.slice(m?.[0].length ?? 0);
		if (!line.trim() && lines.length > 1) return line;
		if (all) return indent + rest;
		return indent + make(n++) + rest;
	});
	const text = next.join("\n");
	replaceRange(ta, start, end, text);
	if (lines.length === 1) {
		const caret = start + text.length;
		ta.setSelectionRange(caret, caret);
	} else ta.setSelectionRange(start, start + text.length);
}

/** Wrap the selected lines in a fenced code block. */
export function fenceSelection(ta: HTMLTextAreaElement) {
	const { start, end, lines } = selectedLines(ta);
	const body = lines.join("\n");
	const text = `\`\`\`\n${body}\n\`\`\``;
	replaceRange(ta, start, end, text);
	const caret = start + 3;
	ta.setSelectionRange(caret, caret);
}

/** Insert a standalone Markdown block (table, image, rule) around the caret line. */
export function insertSnippet(
	ta: HTMLTextAreaElement,
	snippet: string,
	select?: [number, number],
) {
	const { selectionEnd: e, value } = ta;
	const lineStart = value.lastIndexOf("\n", e - 1) + 1;
	const nl = value.indexOf("\n", e);
	const lineEnd = nl === -1 ? value.length : nl;
	const emptyLine = !value.slice(lineStart, lineEnd).trim();
	// Replace an empty caret line, otherwise go after the caret line.
	const from = emptyLine ? lineStart : lineEnd;
	const to = lineEnd;
	const preceding = value.slice(0, from);
	const following = value.slice(to);
	const before =
		preceding === "" || preceding.endsWith("\n\n")
			? ""
			: preceding.endsWith("\n")
				? "\n"
				: "\n\n";
	const after =
		following === ""
			? "\n"
			: following.startsWith("\n\n")
				? ""
				: following.startsWith("\n")
					? "\n"
					: "\n\n";
	replaceRange(ta, from, to, before + snippet + after);
	const base = from + before.length;
	if (select) ta.setSelectionRange(base + select[0], base + select[1]);
	else ta.setSelectionRange(base + snippet.length, base + snippet.length);
}

/** Block type of the caret line, for the toolbar's type selector. */
export function lineBlockType(ta: HTMLTextAreaElement): {
	type: string;
	level?: number;
} {
	const { selectionStart: s, value } = ta;
	const line = value.slice(value.lastIndexOf("\n", s - 1) + 1).split("\n")[0];
	const h = line.match(/^\s{0,3}(#{1,6})\s/);
	if (h) return { type: "heading", level: h[1].length };
	if (/^\s*>\s?\[![A-Za-z]+\]/.test(line)) return { type: "callout" };
	if (/^\s*>/.test(line)) return { type: "quote" };
	if (/^\s*[-*+]\s+\[[ xX]\]/.test(line)) return { type: "todo" };
	if (/^\s*[-*+]\s/.test(line)) return { type: "bulleted" };
	if (/^\s*\d+[.)]\s/.test(line)) return { type: "numbered" };
	return { type: "paragraph" };
}

/** Strip inline Markdown (bold, italic, underline, strike, code, links) from the selection. */
export function clearInlineSyntax(ta: HTMLTextAreaElement) {
	const { selectionStart: s, selectionEnd: e, value } = ta;
	if (s === e) return;
	const text = value
		.slice(s, e)
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/~~(.+?)~~/g, "$1")
		.replace(/<u\s*>(.*?)<\/u\s*>/gi, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/(^|[^*\w])[*_]([^*_\s][^*_]*?)[*_](?![*\w])/g, "$1$2");
	if (text === value.slice(s, e)) return;
	replaceRange(ta, s, e, text);
	ta.setSelectionRange(s, s + text.length);
}

/** Indent (+1) or outdent (-1) the selected lines by two spaces. */
export function indentLines(ta: HTMLTextAreaElement, delta: 1 | -1) {
	const { selectionStart: s, selectionEnd: e, value } = ta;
	const start = value.lastIndexOf("\n", s - 1) + 1;
	const endBreak = value.indexOf(
		"\n",
		e - (e > s && value[e - 1] === "\n" ? 1 : 0),
	);
	const stop = endBreak === -1 ? value.length : endBreak;
	const chunk = value.slice(start, stop);
	const changed =
		delta > 0
			? chunk.replace(/^/gm, "  ")
			: chunk.replace(/^(?: {1,2}|\t)/gm, "");
	if (changed === chunk) return;
	replaceRange(ta, start, stop, changed);
	ta.setSelectionRange(start, start + changed.length);
}

/** Markdown for an empty table with `rows` rows (the first is the header) and `cols` columns. */
export function tableSnippet(rows: number, cols: number, column: string) {
	const head = `| ${Array.from({ length: cols }, (_, i) => `${column} ${i + 1}`).join(" | ")} |`;
	const rule = `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`;
	const body = Array.from(
		{ length: Math.max(1, rows - 1) },
		() => `|${"  |".repeat(cols)}`,
	);
	return [head, rule, ...body].join("\n");
}

/** Wrap the selection in `<span style="…">` (Markdown has no color/size syntax). */
export function wrapStyleSpan(
	ta: HTMLTextAreaElement,
	css: string,
	placeholder: string,
) {
	wrapSelection(ta, `<span style="${css}">`, "</span>", placeholder);
}

/**
 * Set `align` / `line-height` in the trailing `<!-- … -->` style comment of
 * each selected line (`null` removes the key).
 */
export function setLineStyle(
	ta: HTMLTextAreaElement,
	key: "align" | "line-height",
	value: string | null,
) {
	const { selectionStart: s, selectionEnd: e, value: text } = ta;
	const start = text.lastIndexOf("\n", s - 1) + 1;
	const endBreak = text.indexOf(
		"\n",
		e - (e > s && text[e - 1] === "\n" ? 1 : 0),
	);
	const stop = endBreak === -1 ? text.length : endBreak;
	const re =
		/[ \t]*<!--\s*((?:(?:align|line-height|indent)\s*:\s*[\w.]+\s*;?\s*)+)-->[ \t]*$/;
	const changed = text
		.slice(start, stop)
		.split("\n")
		.map((line) => {
			if (!line.trim()) return line;
			const m = line.match(re);
			const decls = new Map<string, string>();
			for (const d of (m?.[1] ?? "").split(";")) {
				const [k, v] = d.split(":").map((x) => x?.trim());
				if (k && v) decls.set(k, v);
			}
			if (value === null || (key === "align" && value === "left"))
				decls.delete(key);
			else decls.set(key, value);
			const body = m ? line.slice(0, m.index) : line;
			const comment = [...decls].map(([k, v]) => `${k}: ${v}`).join("; ");
			return comment ? `${body} <!-- ${comment} -->` : body;
		})
		.join("\n");
	if (changed === text.slice(start, stop)) return;
	replaceRange(ta, start, stop, changed);
	ta.setSelectionRange(start, start + changed.length);
}
