import {
	MARK_ORDER,
	normalize,
	parseStyleCss,
	styleCss,
} from "../model/inline";
import { pieceOf, readAsPieces, readPiece } from "../model/pieces";
import {
	type MarkKey,
	type Marks,
	type Run,
	STYLE_MARKS,
	type StyleMark,
} from "../model/types";

/* ------------------------------------------------------------------ */
/* Parse                                                               */
/* ------------------------------------------------------------------ */

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!~|<>=$]/;

function isWordChar(ch: string | undefined) {
	return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function isSpace(ch: string | undefined) {
	return ch === undefined || /\s/.test(ch);
}

/** Find the closing delimiter for an emphasis-like span starting at `from`. */
function findClose(src: string, from: number, delim: string): number {
	let i = from;
	while (i < src.length) {
		const ch = src[i];
		// What is in a piece is its own, also a `*`.
		const piece = readPiece(src, i);
		if (piece) {
			i = piece.end;
			continue;
		}
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "`") {
			// skip code spans
			let ticks = 0;
			while (src[i + ticks] === "`") ticks++;
			const fence = "`".repeat(ticks);
			const end = src.indexOf(fence, i + ticks);
			if (end !== -1) {
				i = end + ticks;
				continue;
			}
		}
		if (src.startsWith(delim, i) && i > from && !isSpace(src[i - 1])) {
			const after = src[i + delim.length];
			// `**` should not close a `*` span, and vice versa
			if (delim.length === 1 && after === delim && src[i - 1] !== delim) {
				// e.g. *a**b** — let the longer delimiter win
				const nested = findClose(src, i + 2, delim + delim);
				if (nested !== -1) {
					i = nested + 2;
					continue;
				}
			}
			if (delim[0] === "_" && isWordChar(after)) {
				i++;
				continue;
			}
			// `**a *b***`: an open inner delimiter claims the start of the run.
			let run = 0;
			while (src[i + run] === delim[0]) run++;
			if (run > delim.length) {
				const inner = src.slice(from, i).split(delim[0]).length - 1;
				if (inner % 2 === 1) return i + run - delim.length;
			}
			return i;
		}
		i++;
	}
	return -1;
}

function parseLink(src: string, i: number) {
	// [text](href "title")
	let depth = 0;
	let j = i;
	for (; j < src.length; j++) {
		const ch = src[j];
		if (ch === "\\") {
			j++;
			continue;
		}
		if (ch === "[") depth++;
		else if (ch === "]") {
			depth--;
			if (depth === 0) break;
		}
	}
	if (j >= src.length || src[j + 1] !== "(") return null;
	let k = j + 2;
	let parens = 1;
	for (; k < src.length; k++) {
		if (src[k] === "\\") {
			k++;
			continue;
		}
		if (src[k] === "(") parens++;
		else if (src[k] === ")") {
			parens--;
			if (parens === 0) break;
		}
	}
	if (k >= src.length) return null;
	const label = src.slice(i + 1, j);
	let target = src.slice(j + 2, k).trim();
	const titled = target.match(/^(\S+)\s+["'(].*["')]$/);
	if (titled) target = titled[1];
	if (target.startsWith("<") && target.endsWith(">"))
		target = target.slice(1, -1);
	return { label, href: target, end: k + 1 };
}

/** `<span style="…">…</span>` (with nesting) starting at `i`. */
function matchSpan(src: string, i: number) {
	const open = src.slice(i).match(/^<span\s+style\s*=\s*"([^"]*)"\s*>/i);
	if (!open) return null;
	let depth = 1;
	const j = i + open[0].length;
	const tag = /<span\b[^>]*>|<\/span\s*>/gi;
	tag.lastIndex = j;
	for (let m = tag.exec(src); m; m = tag.exec(src)) {
		if (src[m.index - 1] === "\\") continue;
		depth += m[0][1] === "/" ? -1 : 1;
		if (depth === 0) {
			return {
				css: open[1],
				inner: src.slice(j, m.index),
				end: m.index + m[0].length,
			};
		}
	}
	return null;
}

/** `<u>…</u>` (with nesting) starting at `i`: Markdown has no underline syntax. */
function matchUnderline(src: string, i: number) {
	const open = src.slice(i).match(/^<u\s*>/i);
	if (!open) return null;
	let depth = 1;
	const j = i + open[0].length;
	const tag = /<u\s*>|<\/u\s*>/gi;
	tag.lastIndex = j;
	for (let m = tag.exec(src); m; m = tag.exec(src)) {
		if (src[m.index - 1] === "\\") continue;
		depth += m[0][1] === "/" ? -1 : 1;
		if (depth === 0)
			return { inner: src.slice(j, m.index), end: m.index + m[0].length };
	}
	return null;
}

export function parseInline(src: string, marks: Marks = {}): Run[] {
	const out: Run[] = [];
	let buf = "";
	const flush = () => {
		if (buf) out.push({ text: buf, marks: { ...marks } });
		buf = "";
	};
	let i = 0;
	while (i < src.length) {
		const ch = src[i];
		const found = readPiece(src, i);
		if (found) {
			flush();
			// As in `domToRuns`: never one right after the other.
			if (pieceOf(out[out.length - 1]?.marks))
				out.push({ text: " ", marks: { ...marks } });
			out.push({
				text: found.text,
				marks: { ...marks, [found.piece.key]: true },
			});
			i = found.end;
			continue;
		}
		if (ch === "\\" && i + 1 < src.length && ESCAPABLE.test(src[i + 1])) {
			buf += src[i + 1];
			i += 2;
			continue;
		}
		if (ch === "`") {
			let ticks = 0;
			while (src[i + ticks] === "`") ticks++;
			const fence = "`".repeat(ticks);
			const end = src.indexOf(fence, i + ticks);
			if (end !== -1 && src[end + ticks] !== "`") {
				flush();
				let code = src.slice(i + ticks, end);
				if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1);
				out.push({ text: code, marks: { ...marks, code: true } });
				i = end + ticks;
				continue;
			}
			buf += fence;
			i += ticks;
			continue;
		}
		if (ch === "[" && !marks.link) {
			const link = parseLink(src, i);
			if (link) {
				flush();
				out.push(...parseInline(link.label, { ...marks, link: link.href }));
				i = link.end;
				continue;
			}
		}
		if (ch === "<") {
			const span = matchSpan(src, i);
			if (span) {
				flush();
				const inner: Marks = { ...marks };
				for (const k of STYLE_MARKS) delete inner[k];
				out.push(
					...parseInline(span.inner, { ...inner, ...parseStyleCss(span.css) }),
				);
				i = span.end;
				continue;
			}
			const underline = matchUnderline(src, i);
			if (underline) {
				flush();
				out.push(
					...parseInline(underline.inner, { ...marks, underline: true }),
				);
				i = underline.end;
				continue;
			}
			const auto = src.slice(i).match(/^<((?:https?|mailto):[^\s>]+)>/);
			if (auto) {
				flush();
				out.push({ text: auto[1], marks: { ...marks, link: auto[1] } });
				i += auto[0].length;
				continue;
			}
		}
		if (ch === "~" && src[i + 1] === "~" && !isSpace(src[i + 2])) {
			const close = findClose(src, i + 2, "~~");
			if (close !== -1) {
				flush();
				out.push(
					...parseInline(src.slice(i + 2, close), { ...marks, strike: true }),
				);
				i = close + 2;
				continue;
			}
		}
		if (ch === "*" || ch === "_") {
			const intraword = ch === "_" && isWordChar(src[i - 1]);
			let run = 0;
			while (src[i + run] === ch) run++;
			if (!intraword && !isSpace(src[i + run])) {
				// Try strong+em, strong, then em.
				if (run >= 3) {
					const close = findClose(src, i + 3, ch.repeat(3));
					if (close !== -1) {
						flush();
						out.push(
							...parseInline(src.slice(i + 3, close), {
								...marks,
								bold: true,
								italic: true,
							}),
						);
						i = close + 3;
						continue;
					}
				}
				if (run >= 2) {
					const close = findClose(src, i + 2, ch.repeat(2));
					if (close !== -1) {
						flush();
						out.push(
							...parseInline(src.slice(i + 2, close), { ...marks, bold: true }),
						);
						i = close + 2;
						continue;
					}
				}
				const close = findClose(src, i + 1, ch);
				if (close !== -1) {
					flush();
					out.push(
						...parseInline(src.slice(i + 1, close), { ...marks, italic: true }),
					);
					i = close + 1;
					continue;
				}
			}
			buf += ch.repeat(run);
			i += run;
			continue;
		}
		buf += ch;
		i++;
	}
	flush();
	return normalize(out);
}

/* ------------------------------------------------------------------ */
/* Serialize                                                           */
/* ------------------------------------------------------------------ */

const DELIMS: Partial<Record<MarkKey, string>> = {
	bold: "**",
	italic: "*",
	strike: "~~",
};

/** Escape characters that would otherwise be read as Markdown syntax. */
export function escapeText(text: string): string {
	let out = text.replace(/([\\`*~[\]])/g, "\\$1");
	// `_` only matters at word boundaries.
	out = out.replace(/(^|[^\p{L}\p{N}\\])_|_(?=$|[^\p{L}\p{N}])/gu, (_m, pre) =>
		pre !== undefined ? `${pre}\\_` : "\\_",
	);
	out = out.replace(/<(?=[a-zA-Z/!])/g, "\\<");
	return out;
}

/** Escape block-level syntax at the start of each line of a text block. */
export function escapeLineStarts(text: string): string {
	return text
		.split("\n")
		.map((line) =>
			line
				.replace(/^(\s*)(#{1,6}(?:\s|$))/, "$1\\$2")
				.replace(/^(\s*)([>+-])(\s|$)/, "$1\\$2$3")
				.replace(/^(\s*)(\d+)([.)])(\s|$)/, "$1$2\\$3$4")
				.replace(/^(\s*)(={3,}|-{3,})\s*$/, "$1\\$2")
				.replace(/^(\s*)(\|)/, "$1\\$2"),
		)
		.join("\n");
}

function codeSpan(text: string) {
	let ticks = 1;
	for (const m of text.matchAll(/`+/g))
		ticks = Math.max(ticks, m[0].length + 1);
	const fence = "`".repeat(ticks);
	const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
	return `${fence}${pad}${text}${pad}${fence}`;
}

type Open = { key: MarkKey | "style"; value: string | true };

function wanted(marks?: Marks): Open[] {
	const out: Open[] = [];
	const piece = pieceOf(marks)?.key as string | undefined;
	const css = styleCss(marks, true);
	if (css) out.push({ key: "style", value: css });
	for (const key of MARK_ORDER) {
		if (key === "code" || STYLE_MARKS.includes(key as StyleMark)) continue;
		if (key === piece) continue;
		const value = marks?.[key];
		if (value) out.push({ key, value });
	}
	return out;
}

function closer(open: Open) {
	if (open.key === "style") return "</span>";
	if (open.key === "underline") return "</u>";
	if (open.key === "link") return `](${encodeHref(String(open.value))})`;
	return DELIMS[open.key as MarkKey] ?? "";
}

function opener(open: Open) {
	if (open.key === "style")
		return `<span style="${String(open.value).replace(/"/g, "'")}">`;
	if (open.key === "underline") return "<u>";
	return open.key === "link" ? "[" : (DELIMS[open.key as MarkKey] ?? "");
}

export function encodeHref(href: string): string {
	const inline = href.replace(/[\r\n]/g, "");
	return /[\s()>]/.test(inline) ? `<${inline.replaceAll(">", "%3E")}>` : inline;
}

function same(a: Open, b: Open) {
	return a.key === b.key && a.value === b.value;
}

export function serializeInline(runs: Run[] = []): string {
	let out = "";
	const stack: Open[] = [];
	let pendingSpace = "";
	/** The whole text, where only what is plain can be mistaken for a piece. */
	const plain = runs
		.map(({ text, marks }) =>
			marks?.code || pieceOf(marks) ? "\0".repeat(text.length) : text,
		)
		.join("");
	const literal = readAsPieces(plain);
	/** `text` begins at `from` in the whole. */
	const escaped = (text: string, from: number) => {
		let done = "";
		let at = 0;
		for (const place of literal) {
			if (place < from + at || place >= from + text.length) continue;
			done += `${escapeText(text.slice(at, place - from))}\\`;
			at = place - from;
			// The sign itself is not looked at again.
			done += text[at++];
		}
		return done + escapeText(text.slice(at));
	};
	let start = 0;

	const closeTo = (keep: Open[]) => {
		// pop until everything left on the stack is also wanted next
		while (stack.length && !stack.every((o) => keep.some((k) => same(o, k)))) {
			const top = stack.pop() as Open;
			out += closer(top);
		}
	};

	for (let r = 0; r < runs.length; r++) {
		const run = runs[r];
		const want = wanted(run.marks);
		closeTo(want);
		out += pendingSpace;
		pendingSpace = "";
		let text = run.text;
		let from = start;
		start += text.length;
		const piece = pieceOf(run.marks);
		const toOpen = want.filter((w) => !stack.some((s) => same(s, w)));
		if (toOpen.length) {
			// leading whitespace belongs outside the delimiters
			const lead = text.match(/^\s+/)?.[0] ?? "";
			out += escapeText(lead);
			text = text.slice(lead.length);
			from += lead.length;
			for (const o of toOpen) {
				stack.push(o);
				out += opener(o);
			}
		}
		const nextWant = wanted(runs[r + 1]?.marks);
		const willClose =
			stack.length > 0 && !stack.every((o) => nextWant.some((k) => same(o, k)));
		if (willClose && !run.marks?.code && !piece) {
			const trail = text.match(/\s+$/)?.[0] ?? "";
			text = text.slice(0, text.length - trail.length);
			pendingSpace = escapeText(trail);
		}
		if (piece)
			out += piece.write(text, {
				before: out.at(-1) ?? "",
				after: willClose ? "" : (runs[r + 1]?.text[0] ?? ""),
			});
		else out += run.marks?.code ? codeSpan(text) : escaped(text, from);
	}
	closeTo([]);
	out += pendingSpace;
	return out;
}
