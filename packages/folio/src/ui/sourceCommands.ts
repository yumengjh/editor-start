/**
 * Formatting commands for the Markdown source editor, written against
 * `SourceTextEditor` so they work with the textarea and with CodeMirror.
 * They read only the selection and the lines around it. Each replacement is
 * one undoable edit (the textarea's native undo, the store's undo in
 * CodeMirror).
 */
import type { SourceTextEditor } from "./source/registry";

const BLOCK_PREFIX =
	/^(\s*)(#{1,6}\s+|>\s?(\[![A-Za-z]+\]\s*)?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

function replaceRange(
	ed: SourceTextEditor,
	start: number,
	end: number,
	text: string,
) {
	ed.replace(start, end, text);
}

/** The lines the selection touches (a final line break selects no more). */
function selectedLines(ed: SourceTextEditor) {
	const { start: s, end: e } = ed.selection();
	const start = ed.lineStart(s);
	const end = ed.lineEnd(e > s && ed.slice(e - 1, e) === "\n" ? e - 1 : e);
	return { start, end, lines: ed.slice(start, end).split("\n") };
}

/** Toggle inline delimiters around the selection, e.g. `**`. */
export function wrapSelection(
	ed: SourceTextEditor,
	before: string,
	after = before,
	placeholder = "",
) {
	const { start: s, end: e } = ed.selection();
	const selected = ed.slice(s, e);
	// Already wrapped (markers outside the selection): unwrap.
	if (
		s >= before.length &&
		ed.slice(s - before.length, s) === before &&
		ed.slice(e, e + after.length) === after
	) {
		replaceRange(ed, s - before.length, e + after.length, selected);
		ed.select(s - before.length, e - before.length);
		return;
	}
	// Markers included in the selection: unwrap.
	if (
		selected.length >= before.length + after.length &&
		selected.startsWith(before) &&
		selected.endsWith(after)
	) {
		const inner = selected.slice(before.length, selected.length - after.length);
		replaceRange(ed, s, e, inner);
		ed.select(s, s + inner.length);
		return;
	}
	const text = selected || placeholder;
	replaceRange(ed, s, e, before + text + after);
	ed.select(s + before.length, s + before.length + text.length);
}

export function insertLink(ed: SourceTextEditor, placeholder: string) {
	const { start: s, end: e } = ed.selection();
	const text = ed.slice(s, e) || placeholder;
	const url = /^https?:\/\/\S+$/.test(text) ? text : "https://";
	const label = url === text ? placeholder : text;
	replaceRange(ed, s, e, `[${label}](${url})`);
	const urlStart = s + label.length + 3;
	ed.select(urlStart, urlStart + url.length);
}

/**
 * Give every selected line a block prefix (`# `, `- `, `> `…). When all
 * lines already carry exactly that prefix, remove it instead.
 */
export function setLinePrefix(
	ed: SourceTextEditor,
	prefix: string | ((i: number) => string),
) {
	const { start, end, lines } = selectedLines(ed);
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
	replaceRange(ed, start, end, text);
	if (lines.length === 1) {
		const caret = start + text.length;
		ed.select(caret, caret);
	} else ed.select(start, start + text.length);
}

/** Wrap the selected lines in a fenced code block. */
export function fenceSelection(ed: SourceTextEditor) {
	const { start, end, lines } = selectedLines(ed);
	const body = lines.join("\n");
	const text = `\`\`\`\n${body}\n\`\`\``;
	replaceRange(ed, start, end, text);
	const caret = start + 3;
	ed.select(caret, caret);
}

/** Insert a standalone Markdown block (table, image, rule) around the caret line. */
export function insertSnippet(
	ed: SourceTextEditor,
	snippet: string,
	select?: [number, number],
) {
	const e = ed.selection().end;
	const lineStart = ed.lineStart(e);
	const lineEnd = ed.lineEnd(e);
	const emptyLine = !ed.slice(lineStart, lineEnd).trim();
	// Replace an empty caret line, otherwise go after the caret line.
	const from = emptyLine ? lineStart : lineEnd;
	const to = lineEnd;
	const before =
		from === 0 || ed.slice(from - 2, from) === "\n\n"
			? ""
			: ed.slice(from - 1, from) === "\n"
				? "\n"
				: "\n\n";
	const following = ed.slice(to, to + 2);
	const after =
		to === ed.length()
			? "\n"
			: following === "\n\n"
				? ""
				: following.startsWith("\n")
					? "\n"
					: "\n\n";
	replaceRange(ed, from, to, before + snippet + after);
	const base = from + before.length;
	if (select) ed.select(base + select[0], base + select[1]);
	else ed.select(base + snippet.length, base + snippet.length);
}

/** Block type of the caret line, for the toolbar's type selector. */
export function lineBlockType(ed: SourceTextEditor): {
	type: string;
	level?: number;
} {
	const s = ed.selection().start;
	const line = ed.slice(ed.lineStart(s), ed.lineEnd(s));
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
export function clearInlineSyntax(ed: SourceTextEditor) {
	const { start: s, end: e } = ed.selection();
	if (s === e) return;
	const original = ed.slice(s, e);
	const text = original
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/~~(.+?)~~/g, "$1")
		.replace(/<u\s*>(.*?)<\/u\s*>/gi, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/(^|[^*\w])[*_]([^*_\s][^*_]*?)[*_](?![*\w])/g, "$1$2");
	if (text === original) return;
	replaceRange(ed, s, e, text);
	ed.select(s, s + text.length);
}

/** Indent (+1) or outdent (-1) the selected lines by two spaces. */
export function indentLines(ed: SourceTextEditor, delta: 1 | -1) {
	const { start, end: stop } = selectedLines(ed);
	const chunk = ed.slice(start, stop);
	const changed =
		delta > 0
			? chunk.replace(/^/gm, "  ")
			: chunk.replace(/^(?: {1,2}|\t)/gm, "");
	if (changed === chunk) return;
	replaceRange(ed, start, stop, changed);
	ed.select(start, start + changed.length);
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
	ed: SourceTextEditor,
	css: string,
	placeholder: string,
) {
	wrapSelection(ed, `<span style="${css}">`, "</span>", placeholder);
}

/**
 * Set `align` / `line-height` in the trailing `<!-- … -->` style comment of
 * each selected line (`null` removes the key).
 */
export function setLineStyle(
	ed: SourceTextEditor,
	key: "align" | "line-height",
	value: string | null,
) {
	const { start, end: stop } = selectedLines(ed);
	const original = ed.slice(start, stop);
	const re =
		/[ \t]*<!--\s*((?:(?:align|line-height|indent)\s*:\s*[\w.]+\s*;?\s*)+)-->[ \t]*$/;
	const changed = original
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
	if (changed === original) return;
	replaceRange(ed, start, stop, changed);
	ed.select(start, start + changed.length);
}
