import { pieceFrom, pieceNamed, pieceOf, withoutPiece } from "./pieces";
import { drawnStyle, markOf, textStyle, textStyles } from "./textStyles";
import type { MarkKey, Marks, Run, StyleMark, ToggleMark } from "./types";
import { SAFE_WEIGHT } from "./weight";

/** Canonical render/serialize order of marks, outermost first. */
export const MARK_ORDER: MarkKey[] = [
	"color",
	"bg",
	"size",
	"weight",
	"link",
	"bold",
	"italic",
	"underline",
	"strike",
	"code",
];

export function marksEqual(a?: Marks, b?: Marks): boolean {
	for (const key of MARK_ORDER) {
		if ((a?.[key] ?? undefined) !== (b?.[key] ?? undefined)) return false;
	}
	return true;
}

function cleanMarks(marks?: Marks): Marks | undefined {
	if (!marks) return undefined;
	const out: Marks = {};
	let any = false;
	for (const key of MARK_ORDER) {
		const value = marks[key];
		if (value) {
			(out as Record<string, unknown>)[key] = value;
			any = true;
		}
	}
	return any ? out : undefined;
}

/** Merge adjacent runs with equal marks and drop empty runs. */
export function normalize(runs: Run[]): Run[] {
	const out: Run[] = [];
	for (const run of runs) {
		if (!run.text) continue;
		const marks = cleanMarks(run.marks);
		const last = out[out.length - 1];
		if (last && marksEqual(last.marks, marks)) {
			out[out.length - 1] = { ...last, text: last.text + run.text };
		} else {
			out.push(marks ? { text: run.text, marks } : { text: run.text });
		}
	}
	return out;
}

export function runsEqual(a: Run[] = [], b: Run[] = []): boolean {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i].text !== b[i].text || !marksEqual(a[i].marks, b[i].marks)) {
			return false;
		}
	}
	return true;
}

export function textOf(runs: Run[] = []): string {
	let s = "";
	for (const run of runs) s += run.text;
	return s;
}

export function lengthOf(runs: Run[] = []): number {
	let n = 0;
	for (const run of runs) n += run.text.length;
	return n;
}

export function fromText(text: string, marks?: Marks): Run[] {
	return normalize([{ text, marks }]);
}

export function sliceRuns(runs: Run[], start: number, end = Infinity): Run[] {
	const out: Run[] = [];
	let pos = 0;
	for (const run of runs) {
		const runStart = pos;
		const runEnd = pos + run.text.length;
		pos = runEnd;
		if (runEnd <= start) continue;
		if (runStart >= end) break;
		const from = Math.max(0, start - runStart);
		const to = Math.min(run.text.length, end - runStart);
		if (to > from) out.push({ ...run, text: run.text.slice(from, to) });
	}
	return normalize(out);
}

export function concatRuns(...parts: Run[][]): Run[] {
	return normalize(parts.flat());
}

/** Two pieces that come to stand side by side would become one. */
function joinRuns(...parts: Run[][]): Run[] {
	const out: Run[] = [];
	for (const part of parts) {
		if (pieceOf(out[out.length - 1]?.marks) && pieceOf(part[0]?.marks))
			out.push({ text: " " });
		out.push(...part);
	}
	return normalize(out);
}

export function deleteRange(runs: Run[], start: number, end: number): Run[] {
	if (end <= start) return runs;
	return joinRuns(sliceRuns(runs, 0, start), sliceRuns(runs, end));
}

export function insertRuns(runs: Run[], offset: number, inserted: Run[]) {
	return joinRuns(
		sliceRuns(runs, 0, offset),
		inserted,
		sliceRuns(runs, offset),
	);
}

/** Where the piece is that ends at `offset` (-1) or begins there (1). */
export function pieceBeside(runs: Run[], offset: number, dir: -1 | 1) {
	let start = 0;
	for (const { text, marks } of runs) {
		const end = start + text.length;
		if ((dir < 0 ? end : start) === offset && pieceOf(marks))
			return { start, end };
		start = end;
	}
	return null;
}

/** The text with something else, just as long, for what only a piece may read. */
export const textBesidePieces = (runs: Run[]) =>
	runs
		.map(({ text, marks }) =>
			pieceOf(marks) ? "\0".repeat(text.length) : text,
		)
		.join("");

export function insertText(
	runs: Run[],
	offset: number,
	text: string,
	marks?: Marks,
): Run[] {
	return insertRuns(runs, offset, [{ text, marks }]);
}

/**
 * Marks of the character just before `offset` (or after it at offset 0), for
 * text to go on with: never that it is a piece.
 */
export function marksAt(runs: Run[], offset: number): Marks | undefined {
	let pos = 0;
	for (let i = 0; i < runs.length; i++) {
		const run = runs[i];
		const end = pos + run.text.length;
		if ((offset > pos && offset <= end) || (offset === 0 && pos === 0))
			return withoutPiece(run.marks);
		pos = end;
	}
	return undefined;
}

/**
 * Marks that newly typed text should carry at `offset`: inherit the
 * previous character, but don't extend inline code or links past their end.
 */
export function typingMarksAt(runs: Run[], offset: number): Marks | undefined {
	if (offset === 0) return undefined;
	const before = marksAt(runs, offset);
	if (!before) return undefined;
	const after = offset < lengthOf(runs) ? marksAt(runs, offset + 1) : undefined;
	const out: Marks = { ...before };
	if (out.code && !after?.code) delete out.code;
	if (out.link && after?.link !== out.link) delete out.link;
	return cleanMarks(out);
}

/** True when every character in [start, end) carries `key`. */
export function rangeHasMark(
	runs: Run[],
	start: number,
	end: number,
	key: MarkKey,
): boolean {
	if (end <= start) return Boolean(marksAt(runs, start)?.[key]);
	const part = sliceRuns(runs, start, end);
	return part.length > 0 && part.every((run) => Boolean(run.marks?.[key]));
}

export function setMark(
	runs: Run[],
	start: number,
	end: number,
	key: MarkKey,
	value: Marks[MarkKey] | undefined,
): Run[] {
	if (end <= start) return runs;
	const middle = sliceRuns(runs, start, end).map((run) => {
		// It is no code, though its source may look like some.
		if (key === "code" && value && pieceOf(run.marks)) return run;
		const marks: Marks = { ...run.marks };
		if (value) (marks as Record<string, unknown>)[key] = value;
		else delete marks[key];
		// Each says how heavy it is: the later one holds.
		if (key === "bold" && value) delete marks.weight;
		if (key === "weight" && value) delete marks.bold;
		// Inline code holds raw text only.
		if (key === "code" && value) {
			delete marks.bold;
			delete marks.italic;
			delete marks.underline;
			delete marks.strike;
		}
		return { text: run.text, marks };
	});
	return concatRuns(sliceRuns(runs, 0, start), middle, sliceRuns(runs, end));
}

/** A style chosen for a range, where a plugin may keep a part of the old one. */
export function setStyleMark(
	runs: Run[],
	start: number,
	end: number,
	key: MarkKey,
	value: Marks[MarkKey] | undefined,
): Run[] {
	const merge = textStyle(key)?.merge;
	if (!merge || typeof value !== "string" || end <= start)
		return setMark(runs, start, end, key, value);
	let next = runs;
	let at = start;
	for (const run of sliceRuns(runs, start, end)) {
		const to = at + run.text.length;
		next = setMark(
			next,
			at,
			to,
			key,
			merge(run.marks?.[key as StyleMark], value),
		);
		at = to;
	}
	return next;
}

export function toggleMark(
	runs: Run[],
	start: number,
	end: number,
	key: ToggleMark,
): Run[] {
	const has = rangeHasMark(runs, start, end, key);
	return setMark(runs, start, end, key, has ? undefined : true);
}

/** The link href covering [start, end), if the whole range is one link. */
export function linkAt(runs: Run[], start: number, end: number) {
	const part = end > start ? sliceRuns(runs, start, end) : [];
	if (end <= start) return marksAt(runs, start)?.link;
	const href = part[0]?.marks?.link;
	return href && part.every((r) => r.marks?.link === href) ? href : undefined;
}

/* ------------------------------------------------------------------ */
/* DOM conversion                                                      */
/* ------------------------------------------------------------------ */

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** Escape text content the same way `innerHTML` serializes it. */
function escapeTextHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: Match URL Standard C0 controls as well as the existing trim whitespace.
const URL_EDGE_WHITESPACE = /[\s\u0000-\u001f]/;

export function safeHref(href: string): string {
	let start = 0;
	let end = href.length;
	while (start < end && URL_EDGE_WHITESPACE.test(href[start])) start++;
	while (start < end && URL_EDGE_WHITESPACE.test(href[end - 1])) end--;
	const normalized = href.slice(start, end).replace(/[\t\n\r]/g, "");
	if (/^(javascript|vbscript|data):/i.test(normalized)) return "#";
	return normalized;
}

const SAFE_CSS_VALUE = /^[#\w\s.,%()-]{1,40}$/;
/** For what plugins add: nothing that ends the value or fetches something. */
const UNSAFE_CSS = /[;:"'<>{}\\@]|url\(|\/\*/i;
/** A picture that is all there: one that is drawn as a background runs nothing. */
const PICTURE = /url\(data:image\/svg\+xml,[\w%.~*!-]*\)/g;

/**
 * `color: …; background-color: …; font-size: …; font-weight: …` for the style marks, or "".
 * `kept`: to be stored, not drawn; for those of plugins that can differ.
 */
export function styleCss(
	m?: Marks,
	kept = false,
	/** Only what goes around the words, or all but that. */
	joined?: boolean,
): string {
	if (!m) return "";
	const parts: string[] = [];
	for (const style of textStyles()) {
		if (joined !== undefined && joined !== Boolean(style.joined)) continue;
		const chosen = m[markOf(style)];
		// Read once more: a document from elsewhere may have anything in it.
		const own = chosen && style.read(chosen, false);
		if (!own) continue;
		const drawn = kept ? { [style.css]: own } : drawnStyle(style, own);
		for (const [css, value] of Object.entries(drawn))
			if (!UNSAFE_CSS.test(value.replace(PICTURE, "")))
				parts.push(`${css}: ${value}`);
	}
	if (joined) return parts.join("; ");
	if (m.color && SAFE_CSS_VALUE.test(m.color)) parts.push(`color: ${m.color}`);
	if (m.bg && SAFE_CSS_VALUE.test(m.bg))
		parts.push(`background-color: ${m.bg}`);
	if (m.size && SAFE_CSS_VALUE.test(m.size)) parts.push(`font-size: ${m.size}`);
	if (m.weight && SAFE_WEIGHT.test(m.weight))
		parts.push(`font-weight: ${m.weight}`);
	return parts.join("; ");
}

/** Whether a size was chosen for some of the text. */
export const hasSizes = (runs: Run[] = []) =>
	runs.some((run) => run.marks?.size);

/** The size chosen for how the text starts: what stands before it goes by it. */
export function leadingSize(runs?: Run[]): string | undefined {
	const size = runs?.find((run) => run.text)?.marks?.size;
	return size && SAFE_CSS_VALUE.test(size) ? size : undefined;
}

/** The size chosen for the text that ends at `offset`; at the start, for what follows. */
export function sizeAt(runs: Run[], offset: number): string | undefined {
	const size = marksAt(runs, offset)?.size;
	return size && SAFE_CSS_VALUE.test(size) ? size : undefined;
}

/** Read the style marks back from a CSS declaration list. */
export function parseStyleCss(css: string): Pick<Marks, StyleMark> {
	const out: Pick<Marks, StyleMark> = {};
	for (const decl of css.split(";")) {
		const i = decl.indexOf(":");
		if (i < 0) continue;
		const prop = decl.slice(0, i).trim().toLowerCase();
		const value = decl.slice(i + 1).trim();
		for (const style of textStyles()) {
			const own = style.css === prop && style.read(value, false);
			if (own) out[markOf(style)] = own;
		}
		if (!value || !SAFE_CSS_VALUE.test(value)) continue;
		if (prop === "color") out.color = value;
		else if (prop === "background-color" || prop === "background")
			out.bg = value;
		else if (prop === "font-size") out.size = value;
		else if (prop === "font-weight" && SAFE_WEIGHT.test(value))
			out.weight = value;
	}
	return out;
}

/** The HTML inside editable blocks. A line through text goes by the size of the
 * element that has it: among several sizes, each text has its own to draw it. */
export const editableHtml = (runs: Run[]) =>
	runsToHtml(runs, hasSizes(runs), "edit");

/**
 * Who it is for: "html" other programs and files; "view" a page with the
 * stylesheets; "edit" the editable text, whose DOM is read back.
 */
export type InlineFor = "html" | "view" | "edit";

/** The element of a piece in an editable text; see ui/pieceElement.ts. */
export const PIECE_TAG = "fo-piece";
/**
 * On both sides of a piece in an editable text, without a width. Right beside
 * something one cannot write in, Chromium takes the letters of an input method
 * twice, or puts them on the other side; next to a picture it does not.
 */
const EDGE = '<img data-fo-beside="" alt="">';

function pieceHtml(
	piece: NonNullable<ReturnType<typeof pieceOf>>,
	text: string,
	as: InlineFor,
	newline: string,
) {
	const source = escapeTextHtml(text).replaceAll("\n", newline);
	if (as === "edit")
		return `${EDGE}<${PIECE_TAG} data-piece="${piece.key}" contenteditable="false">${source}</${PIECE_TAG}>${EDGE}`;
	const drawn =
		as === "html" ? (piece.html ?? piece.view)?.(text) : piece.view?.(text);
	return drawn ?? source;
}

/**
 * Render runs to canonical inline HTML; `apart`: an element for each of them.
 * `newline` is what a line break of the text becomes. Never replace them in the
 * result: what a piece draws has its own, such as those in the path of a root.
 */
export function runsToHtml(
	runs: Run[] = [],
	apart = false,
	as: InlineFor = "html",
	newline = "\n",
): string {
	let html = "";
	/** What goes around the words here, over all of the runs that have it. */
	let around = "";
	const begin = (css: string) => {
		if (css === around) return;
		if (around) html += "</span>";
		if (css) html += `<span data-fo-joined="" style="${escapeHtml(css)}">`;
		around = css;
	};
	for (const run of runs) {
		begin(styleCss(run.marks, false, true));
		const m = run.marks;
		const piece = pieceOf(m);
		let inner = piece
			? pieceHtml(piece, run.text, as, newline)
			: escapeTextHtml(run.text).replaceAll("\n", newline);
		if (m?.code && !piece) inner = `<code>${inner}</code>`;
		if (m?.strike) inner = `<s>${inner}</s>`;
		if (m?.underline) inner = `<u>${inner}</u>`;
		if (m?.italic) inner = `<em>${inner}</em>`;
		if (m?.bold) inner = `<strong>${inner}</strong>`;
		const css = styleCss(m, false, false);
		if (css)
			inner = `<span data-fo="" style="${escapeHtml(css)}">${inner}</span>`;
		else if (apart) inner = `<span data-fo="">${inner}</span>`;
		if (m?.link) {
			const href = escapeHtml(safeHref(m.link));
			inner = `<a href="${href}" title="${href}">${inner}</a>`;
		}
		html += inner;
	}
	begin("");
	// A trailing newline needs a sentinel <br> to be visible.
	if (html.endsWith(newline)) html += '<br data-trailing="">';
	return html;
}

const BLOCK_TAGS = new Set([
	"DIV",
	"P",
	"LI",
	"H1",
	"H2",
	"H3",
	"H4",
	"H5",
	"H6",
	"BLOCKQUOTE",
	"PRE",
	"TR",
]);

function isLastNode(node: Node, root: Node): boolean {
	let current: Node | null = node;
	while (current && current !== root) {
		let next = current.nextSibling;
		while (next && next.nodeType === Node.TEXT_NODE && !next.nodeValue)
			next = next.nextSibling;
		if (next) return false;
		current = current.parentNode;
	}
	return true;
}

/** Parse inline DOM (an editable block, or pasted HTML) back into runs. */
export function domToRuns(root: Node): Run[] {
	const out: Run[] = [];
	/** Two of them side by side would become one: there is always a space. */
	const addPiece = (key: string, source: string, marks: Marks) => {
		const text = source.replace(/\s+/g, " ").trim();
		if (!text) return;
		if (pieceOf(out[out.length - 1]?.marks)) out.push({ text: " ", marks });
		out.push({ text, marks: { ...marks, [key]: true } });
	};
	const walk = (node: Node, marks: Marks) => {
		if (node.nodeType === Node.TEXT_NODE) {
			let text = node.nodeValue ?? "";
			// Where the caret is behind inline code: dom/selection.ts, `stepOut`.
			if (node.parentElement?.hasAttribute("data-fo-edge"))
				text = text.replace(/^\u200b/, "");
			if (text) out.push({ text: text.replace(/ /g, " "), marks });
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as HTMLElement;
		const tag = el.tagName;
		if (tag === "BR") {
			// Browsers park a placeholder <br> at the end of editables; it is not content.
			if (!el.hasAttribute("data-trailing") && !isLastNode(el, root)) {
				out.push({ text: "\n", marks });
			}
			return;
		}
		if (tag === "STYLE" || tag === "SCRIPT" || tag === "META") return;
		if (el.localName === PIECE_TAG) {
			const piece = pieceNamed(el.dataset.piece);
			if (piece) addPiece(piece.key, el.textContent ?? "", marks);
			return;
		}
		const pasted = pieceFrom(el);
		if (pasted) return addPiece(pasted.piece.key, pasted.text, marks);
		const next: Marks = { ...marks };
		if (tag === "STRONG" || tag === "B") next.bold = true;
		if (tag === "EM" || tag === "I") next.italic = true;
		if (tag === "S" || tag === "DEL" || tag === "STRIKE") next.strike = true;
		if (tag === "U" || tag === "INS") next.underline = true;
		if (tag === "CODE" || tag === "KBD" || tag === "SAMP") next.code = true;
		if (tag === "A" && el.getAttribute("href")) {
			next.link = el.getAttribute("href") ?? undefined;
		}
		// Only our own spans carry colors/sizes: pasted pages style everything.
		if (tag === "SPAN" && el.hasAttribute("data-fo")) {
			delete next.color;
			delete next.bg;
			delete next.size;
			delete next.weight;
			Object.assign(next, parseStyleCss(el.getAttribute("style") ?? ""));
		}
		if (tag === "SPAN" && el.hasAttribute("data-fo-joined")) {
			const own = parseStyleCss(el.getAttribute("style") ?? "");
			for (const style of textStyles())
				if (style.joined && own[markOf(style)])
					next[markOf(style)] = own[markOf(style)];
		}
		const style = el.style;
		if (style) {
			// In a span of ours it is the mark that was just read.
			const weight = el.hasAttribute("data-fo") ? "" : style.fontWeight;
			if (weight === "bold" || Number(weight) >= 600) next.bold = true;
			if (weight === "normal" || (weight && Number(weight) < 600)) {
				delete next.bold;
			}
			if (style.fontStyle === "italic") next.italic = true;
			if (style.textDecoration?.includes("line-through")) next.strike = true;
			// Pages underline their links: that is the link, not an underline mark.
			if (tag !== "A" && style.textDecoration?.includes("underline"))
				next.underline = true;
		}
		const isBlock = BLOCK_TAGS.has(tag) && el !== root;
		if (isBlock && out.length > 0 && !textOf(out).endsWith("\n")) {
			out.push({ text: "\n" });
		}
		for (const child of Array.from(el.childNodes)) walk(child, next);
	};
	walk(root, {});
	const runs = normalize(out);
	// Drop a single trailing newline introduced by block wrappers.
	return runs;
}
