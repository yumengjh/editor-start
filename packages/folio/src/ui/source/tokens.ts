/**
 * Token ranges for the virtual source editor. These mirror the HTML
 * highlighters in `ui/highlight.ts` (`highlightCode`, `highlightMarkdown`)
 * span for span, but report `{ from, to, cls }` so the editor can decorate
 * only the lines it renders. Tokens come in document order with an outer
 * token before the tokens nested in it; `cls` is the `fo-tk-*` suffix.
 * Empty tokens are kept so the output matches the HTML exactly; the editor
 * skips them.
 */
import { parseFenceInfo } from "../../code/info";
import { tokenizeCode } from "../../code/tokenize";
import { inlineMarkdown, isMarkdown } from "../highlight";

export interface Token {
	from: number;
	to: number;
	cls: string;
}

const push = (out: Token[], from: number, to: number, cls: string) => {
	out.push({ from, to, cls });
};

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

/** Tokens of `code` (offsets start at `offset`), like `highlightCode`. */
export function codeTokens(
	code: string,
	lang: string,
	offset = 0,
	out: Token[] = [],
): Token[] {
	if (isMarkdown(lang)) return markdownTokens(code, offset, out);
	tokenizeCode(code, lang, (from, to, cls) =>
		push(out, offset + from, offset + to, cls),
	);
	return out;
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

/** Inline Markdown tokens of `text`, like the HTML highlighter's `inlineMd`. */
export function inlineTokens(
	text: string,
	offset = 0,
	out: Token[] = [],
): Token[] {
	for (const m of text.matchAll(inlineMarkdown)) {
		const at = offset + (m.index ?? 0);
		const t = m[0];
		const end = at + t.length;
		if (t.startsWith("\\")) push(out, at, end, "punct");
		else if (t.startsWith("`")) push(out, at, end, "code");
		else if (t.startsWith("![") || t.startsWith("[")) {
			const open = t.startsWith("!") ? 2 : 1;
			const mid = t.indexOf("](");
			push(out, at, end, "link");
			push(out, at, at + open, "punct");
			push(out, at + mid, at + mid + 2, "punct");
			push(out, at + mid + 2, end - 1, "url");
			push(out, end - 1, end, "punct");
		} else if (t.startsWith("**") || t.startsWith("__")) {
			push(out, at, end, "bold");
			push(out, at, at + 2, "punct");
			inlineTokens(t.slice(2, -2), at + 2, out);
			push(out, end - 2, end, "punct");
		} else if (t.startsWith("~~")) {
			push(out, at, end, "strike");
			push(out, at, at + 2, "punct");
			inlineTokens(t.slice(2, -2), at + 2, out);
			push(out, end - 2, end, "punct");
		} else if (/^<u\s*>/i.test(t)) {
			const open = t.match(/^<u\s*>/i)?.[0].length ?? 3;
			const close = t.match(/<\/u\s*>$/i)?.[0].length ?? 4;
			push(out, at, end, "underline");
			push(out, at, at + open, "punct");
			inlineTokens(t.slice(open, t.length - close), at + open, out);
			push(out, end - close, end, "punct");
		} else if (t.startsWith("<")) {
			push(out, at, end, "url");
		} else {
			push(out, at, end, "italic");
			push(out, at, at + 1, "punct");
			inlineTokens(t.slice(1, -1), at + 1, out);
			push(out, end - 1, end, "punct");
		}
	}
	return out;
}

const FENCE_OPEN = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^(\s{0,3}#{1,6})(\s.*|)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^(\s*(?:>\s?)+)(.*)$/;
const ALERT = /^(\[![A-Za-z]+\])(.*)$/;
const LIST = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s)?(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*\|/;

/** An opening code fence: its marker run and language, or null. */
export function fenceOpening(
	line: string,
): { marker: string; lang: string } | null {
	const open = line.match(FENCE_OPEN);
	return open
		? { marker: open[2], lang: parseFenceInfo(open[3]).language }
		: null;
}

const closers = new Map<string, RegExp>();

/** Whether `line` closes a fence opened with `marker`. */
export function closesFence(marker: string, line: string): boolean {
	let re = closers.get(marker);
	if (!re) {
		re = new RegExp(`^\\s{0,3}${marker[0]}{${marker.length},}\\s*$`);
		closers.set(marker, re);
	}
	return re.test(line);
}

/**
 * Tokens of one Markdown line outside code fences (headings, rules, quotes,
 * lists, tables, inline syntax). Fence lines are handled by the caller.
 */
export function markdownLineTokens(
	line: string,
	offset = 0,
	out: Token[] = [],
): Token[] {
	let m = line.match(HEADING);
	if (m) {
		push(out, offset, offset + line.length, "heading");
		push(out, offset, offset + m[1].length, "punct");
		inlineTokens(m[2], offset + m[1].length, out);
		return out;
	}
	if (RULE.test(line)) {
		push(out, offset, offset + line.length, "hr");
		return out;
	}
	m = line.match(QUOTE);
	if (m) {
		const at = offset + m[1].length;
		push(out, offset, at, "quote");
		const alert = m[2].match(ALERT);
		if (alert) {
			push(out, at, at + alert[1].length, "keyword");
			inlineTokens(alert[2], at + alert[1].length, out);
		} else inlineTokens(m[2], at, out);
		return out;
	}
	m = line.match(LIST);
	if (m) {
		let at = offset + m[1].length;
		push(out, at, at + m[2].length, "list");
		at += m[2].length + m[3].length;
		if (m[4]) {
			push(out, at, at + m[4].length, "task");
			at += m[4].length;
		}
		inlineTokens(m[5], at, out);
		return out;
	}
	if (TABLE_ROW.test(line) || TABLE_RULE.test(line)) {
		for (const part of line.matchAll(/[^|]+|\|/g)) {
			const at = offset + (part.index ?? 0);
			if (part[0] === "|") push(out, at, at + 1, "punct");
			else inlineTokens(part[0], at, out);
		}
		return out;
	}
	return inlineTokens(line, offset, out);
}

/**
 * Tokens of a whole Markdown text, code fences included, like
 * `highlightMarkdown`. Each code line gets a `codeblock` token, followed by
 * its code tokens.
 */
export function markdownTokens(
	source: string,
	offset = 0,
	out: Token[] = [],
): Token[] {
	let fence: { marker: string; lang: string } | null = null;
	let bodyStart = -1;
	let bodyLines: [number, number][] = [];
	const flush = (end: number) => {
		if (bodyStart < 0) return;
		const code: Token[] = [];
		codeTokens(source.slice(bodyStart, end), fence?.lang ?? "", 0, code);
		// Interleave line tokens and code tokens in document order.
		let k = 0;
		for (const [from, to] of bodyLines) {
			push(out, offset + from, offset + to, "codeblock");
			while (k < code.length && bodyStart + code[k].from <= to) {
				const t = code[k++];
				push(
					out,
					offset + bodyStart + t.from,
					offset + bodyStart + t.to,
					t.cls,
				);
			}
		}
		while (k < code.length) {
			const t = code[k++];
			push(out, offset + bodyStart + t.from, offset + bodyStart + t.to, t.cls);
		}
		bodyStart = -1;
		bodyLines = [];
	};
	let start = 0;
	for (;;) {
		const nl = source.indexOf("\n", start);
		const end = nl === -1 ? source.length : nl;
		const line = source.slice(start, end);
		if (fence) {
			if (closesFence(fence.marker, line)) {
				flush(start > 0 ? start - 1 : 0);
				push(out, offset + start, offset + end, "fence");
				fence = null;
			} else {
				if (bodyStart < 0) bodyStart = start;
				bodyLines.push([start, end]);
			}
		} else {
			const open = fenceOpening(line);
			if (open) {
				fence = open;
				push(out, offset + start, offset + end, "fence");
			} else markdownLineTokens(line, offset + start, out);
		}
		if (nl === -1) break;
		start = nl + 1;
	}
	if (fence) flush(source.length);
	return out;
}
