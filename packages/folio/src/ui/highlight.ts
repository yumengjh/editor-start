/**
 * Highlighted HTML of code and of Markdown source. Every byte of input is kept
 * so the highlighted layer lines up exactly with the textarea above it.
 */
import { parseFenceInfo } from "../code/info";
import { findLanguage } from "../code/languages";
import { tokenizeCode } from "../code/tokenize";

function esc(text: string) {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

const span = (cls: string, text: string) =>
	`<span class="fo-tk-${cls}">${esc(text)}</span>`;

/* ------------------------------------------------------------------ */
/* Code                                                                */
/* ------------------------------------------------------------------ */

/** Highlight code. Every line stands alone: no span goes over a line break. */
export function highlightCode(code: string, lang: string): string {
	if (isMarkdown(lang)) return highlightMarkdown(code).join("\n");
	let out = "";
	let last = 0;
	tokenizeCode(code, lang, (from, to, cls) => {
		out += esc(code.slice(last, from)) + span(cls, code.slice(from, to));
		last = to;
	});
	return out + esc(code.slice(last));
}

export const isMarkdown = (lang: string) =>
	findLanguage(lang)?.id === "markdown";

/* ------------------------------------------------------------------ */
/* Markdown source                                                     */
/* ------------------------------------------------------------------ */

const INLINE =
	/(`+)(?:(?!\1)[\s\S])+?\1|!?\[[^\]\n]*\]\([^)\n]*\)|\*\*(?!\s)[^*\n]+?\*\*|__(?!\s)[^_\n]+?__|~~[^~\n]+~~|<u\s*>[^\n]*?<\/u\s*>|(?<![*\w])\*(?![\s*])[^*\n]+?\*|(?<![_\w])_(?![\s_])[^_\n]+?_|<https?:[^>\s]+>|\\./g;

function inlineMd(text: string): string {
	let out = "";
	let last = 0;
	for (const m of text.matchAll(INLINE)) {
		const index = m.index ?? 0;
		out += esc(text.slice(last, index));
		const t = m[0];
		if (t.startsWith("\\")) out += span("punct", t);
		else if (t.startsWith("`")) out += span("code", t);
		else if (t.startsWith("![") || t.startsWith("[")) {
			const mid = t.indexOf("](");
			out += `<span class="fo-tk-link">${span("punct", t.startsWith("!") ? "![" : "[")}${esc(
				t.slice(t.startsWith("!") ? 2 : 1, mid),
			)}${span("punct", "](")}${span("url", t.slice(mid + 2, -1))}${span("punct", ")")}</span>`;
		} else if (t.startsWith("**") || t.startsWith("__")) {
			out += `<span class="fo-tk-bold">${span("punct", t.slice(0, 2))}${inlineMd(t.slice(2, -2))}${span("punct", t.slice(-2))}</span>`;
		} else if (t.startsWith("~~")) {
			out += `<span class="fo-tk-strike">${span("punct", "~~")}${inlineMd(t.slice(2, -2))}${span("punct", "~~")}</span>`;
		} else if (/^<u\s*>/i.test(t)) {
			const open = t.match(/^<u\s*>/i)?.[0] ?? "<u>";
			const close = t.match(/<\/u\s*>$/i)?.[0] ?? "</u>";
			out += `<span class="fo-tk-underline">${span("punct", open)}${inlineMd(t.slice(open.length, t.length - close.length))}${span("punct", close)}</span>`;
		} else if (t.startsWith("<")) {
			out += span("url", t);
		} else {
			out += `<span class="fo-tk-italic">${span("punct", t[0])}${inlineMd(t.slice(1, -1))}${span("punct", t[0])}</span>`;
		}
		last = index + t.length;
	}
	return out + esc(text.slice(last));
}

/** Highlight Markdown, returning one HTML string per source line. */
export function highlightMarkdown(source: string): string[] {
	const lines = source.split("\n");
	const out: string[] = [];
	let fence: string | null = null;
	let fenceLang = "";
	let fenceBuf: string[] = [];
	const flushFence = () => {
		const html = highlightCode(fenceBuf.join("\n"), fenceLang).split("\n");
		for (const line of html)
			out.push(`<span class="fo-tk-codeblock">${line}</span>`);
		fenceBuf = [];
	};
	for (const line of lines) {
		if (fence) {
			if (
				new RegExp(`^\\s{0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)
			) {
				flushFence();
				out.push(span("fence", line));
				fence = null;
			} else fenceBuf.push(line);
			continue;
		}
		const open = line.match(/^(\s{0,3})(`{3,}|~{3,})(.*)$/);
		if (open) {
			fence = open[2];
			fenceLang = parseFenceInfo(open[3]).language;
			out.push(span("fence", line));
			continue;
		}
		let m = line.match(/^(\s{0,3}#{1,6})(\s.*|)$/);
		if (m) {
			out.push(
				`<span class="fo-tk-heading">${span("punct", m[1])}${inlineMd(m[2])}</span>`,
			);
			continue;
		}
		if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
			out.push(span("hr", line));
			continue;
		}
		m = line.match(/^(\s*(?:>\s?)+)(.*)$/);
		if (m) {
			const alert = m[2].match(/^(\[![A-Za-z]+\])(.*)$/);
			out.push(
				`${span("quote", m[1])}${alert ? span("keyword", alert[1]) + inlineMd(alert[2]) : inlineMd(m[2])}`,
			);
			continue;
		}
		m = line.match(/^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s)?(.*)$/);
		if (m) {
			out.push(
				`${esc(m[1])}${span("list", m[2])}${esc(m[3])}${m[4] ? span("task", m[4]) : ""}${inlineMd(m[5])}`,
			);
			continue;
		}
		if (/^\s*\|.*\|\s*$/.test(line) || /^\s*\|?\s*:?-+:?\s*\|/.test(line)) {
			out.push(
				line.replace(/[^|]+|\|/g, (part) =>
					part === "|" ? span("punct", "|") : inlineMd(part),
				),
			);
			continue;
		}
		out.push(inlineMd(line));
	}
	if (fence) flushFence();
	return out;
}

/** For `ui/source/tokens.ts`, which reports the same as ranges. */
export { INLINE as inlineMarkdown };
