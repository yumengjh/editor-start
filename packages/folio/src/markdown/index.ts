import { escapeHtml, runsToHtml, textOf } from "../model/inline";
import {
	allSchemas,
	type BlockSchema,
	createBlock,
	floats,
	getSchema,
	indentOf,
	listOrdinals,
	type MarkdownBlockParser,
	type ParseContext,
	readExtended,
	type SerializeContext,
} from "../model/schema";
import { isLimit } from "../model/tidy";
import type { Block, Run } from "../model/types";
import { readFencedBlock } from "./fencedBlock";
import { escapeLineStarts, parseInline, serializeInline } from "./inline";

/* ------------------------------------------------------------------ */
/* Parse                                                               */
/* ------------------------------------------------------------------ */

function sortedParsers(): MarkdownBlockParser[] {
	return allSchemas()
		.flatMap((schema) => schema.parsers ?? [])
		.sort((a, b) => b.priority - a.priority);
}

/** ```block:<type> fenced JSON: the lossless fallback for custom blocks. */
const customFenceParser: MarkdownBlockParser = {
	priority: 1000,
	interruptsParagraph: true,
	parse(lines, index) {
		const open = lines[index].match(/^```block:([\w-]+)\s*$/);
		if (!open) return null;
		let end = index + 1;
		while (end < lines.length && !/^```\s*$/.test(lines[end])) end++;
		if (end === lines.length) return null;
		try {
			const data: unknown = JSON.parse(lines.slice(index + 1, end).join("\n"));
			const block = readFencedBlock(open[1], data, lines.length);
			return block ? { blocks: [block], next: end + 1 } : null;
		} catch {
			return null;
		}
	},
};

/* ------------------------------------------------------------------ */
/* Block style: alignment and line height                              */
/* ------------------------------------------------------------------ */

/** Block props kept in a trailing `<!-- align: center; line-height: 2 -->`. */
export interface BlockStyle {
	align?: "left" | "center" | "right" | "justify";
	lineHeight?: number;
	/** Indent of non-list text blocks (lists nest with Markdown indentation instead). */
	indent?: number;
}

const STYLE_COMMENT =
	/[ \t]*(?<!\\)<!--\s*((?:(?:align|line-height|indent)\s*:\s*[\w.]+\s*;?\s*)+)-->[ \t]*$/;
const ALIGNS = new Set(["left", "center", "right", "justify"]);

function readStyle(body: string): BlockStyle {
	const out: BlockStyle = {};
	for (const decl of body.split(";")) {
		const [k, v] = decl.split(":").map((x) => x?.trim());
		if (k === "align" && ALIGNS.has(v)) out.align = v as BlockStyle["align"];
		if (k === "line-height" && Number(v) > 0 && Number(v) <= 5)
			out.lineHeight = Number(v);
		if (k === "indent" && /^[1-8]$/.test(v)) out.indent = Number(v);
	}
	return out;
}

/** Indent stored in the style comment: only for text blocks that aren't list items. */
function textIndent(block: Block) {
	return getSchema(block.type)?.list ? 0 : indentOf(block);
}

function positiveLineHeight(value: unknown): number | undefined {
	if (typeof value !== "number" && typeof value !== "string") return;
	const height = Number(value);
	return Number.isFinite(height) && height > 0 ? height : undefined;
}

/** The block's style comment, or "" (only text blocks carry one). */
export function blockStyleComment(block: Block): string {
	if (!block.content) return "";
	const { align } = block.props as BlockStyle;
	const lineHeight = positiveLineHeight(block.props.lineHeight);
	const parts: string[] = [];
	const indent = textIndent(block);
	if (indent) parts.push(`indent: ${indent}`);
	if (align && ALIGNS.has(align) && align !== "left")
		parts.push(`align: ${align}`);
	if (lineHeight !== undefined) parts.push(`line-height: ${lineHeight}`);
	return parts.length ? ` <!-- ${parts.join("; ")} -->` : "";
}

/**
 * An indented paragraph: "first" moves in its first line, two letters for each
 * level, as Chinese is written; "all" all of its lines. Lists, headings and
 * quotes always move in as a whole.
 */
export type ParagraphIndent = "first" | "all";

const wholeCopies = new WeakMap<Block, Block>();

/** For `serializeHtml`: with "all", indented paragraphs say so themselves. */
export function withParagraphIndent(
	blocks: Block[],
	indent: ParagraphIndent = "first",
): Block[] {
	if (indent === "first") return blocks;
	return blocks.map((block) => {
		if (block.type !== "paragraph" || !indentOf(block)) return block;
		// The same one each time: views compare them.
		let copy = wholeCopies.get(block);
		if (!copy) {
			copy = { ...block, props: { ...block.props, indentAll: true } };
			wholeCopies.set(block, copy);
		}
		return copy;
	});
}

/** Whether only its first line moves in; in the middle there is no such line. */
export const indentsFirst = (block: Block) =>
	block.type === "paragraph" &&
	block.props.indentAll !== true &&
	block.props.align !== "center" &&
	block.props.align !== "right";

/** Inline CSS for a text block's alignment and line height. */
export function blockStyleCss(block: Block): string {
	// Pictures place themselves: a second style attribute would be ignored.
	if (block.type === "image" || block.type === "sticker") return "";
	const { align } = block.props as BlockStyle;
	const lineHeight = positiveLineHeight(block.props.lineHeight);
	const parts: string[] = [];
	const indent = textIndent(block);
	if (indent)
		parts.push(
			`${indentsFirst(block) ? "text-indent" : "margin-left"}: ${indent * 2}em`,
		);
	if (align && ALIGNS.has(align) && align !== "left")
		parts.push(`text-align: ${align}`);
	if (lineHeight !== undefined) parts.push(`line-height: ${lineHeight}`);
	return parts.join("; ");
}

/** Strip style comments from line ends (outside code fences); remember them by line. */
function extractStyles(lines: string[]) {
	const styles = new Map<number, BlockStyle>();
	let fence: string | null = null;
	lines.forEach((line, i) => {
		const f = line.match(/^\s*(`{3,}|~{3,})/);
		if (f) {
			if (!fence) fence = f[1][0].repeat(f[1].length);
			else if (line.trim().startsWith(fence)) fence = null;
			return;
		}
		if (fence) return;
		const m = line.match(STYLE_COMMENT);
		if (!m) return;
		styles.set(i, readStyle(m[1]));
		lines[i] = line.slice(0, m.index);
	});
	return styles;
}

export function parseMarkdown(markdown: string): Block[] {
	return parseWithMap(markdown).blocks;
}

/**
 * Parse, also reporting which source lines produced each block. `inside`: the
 * text is a part of a document, such as what a quote holds.
 */
export function parseWithMap(
	markdown: string,
	inside = false,
): {
	blocks: Block[];
	ranges: LineRange[];
} {
	const parsers = [customFenceParser, ...sortedParsers()];
	const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
	const styles = extractStyles(lines);
	const blocks: Block[] = [];
	const ranges: LineRange[] = [];
	const ctx: ParseContext = {
		parseInline: (src) => parseInline(src),
		parseBlocks: (src) => parseWithMap(src, true).blocks,
		createBlock,
		get atStart() {
			return !inside && blocks.length === 0;
		},
	};
	let i = 0;
	const lastContent = (from: number, next: number) => {
		let to = next - 1;
		while (to > from && !lines[to]?.trim()) to--;
		return to;
	};

	const tryParsers = (index: number, onlyInterrupting: boolean) => {
		for (const parser of parsers) {
			if (onlyInterrupting && !parser.interruptsParagraph) continue;
			const result = parser.parse(lines, index, ctx);
			if (result && result.next > index) return result;
		}
		return null;
	};

	while (i < lines.length) {
		if (!lines[i].trim()) {
			i++;
			continue;
		}
		const result = tryParsers(i, false);
		if (result) {
			const starts = result.spans ?? result.blocks.map(() => i);
			result.blocks.forEach((block, n) => {
				const from = starts[n];
				const next = n + 1 < starts.length ? starts[n + 1] : result.next;
				ranges.push({ id: block.id, from, to: lastContent(from, next) });
			});
			blocks.push(...result.blocks);
			i = result.next;
			continue;
		}
		// Paragraph: consume lines until a blank line or an interrupting block.
		const para: string[] = [lines[i]];
		const from = i;
		i++;
		while (i < lines.length && lines[i].trim() && !tryParsers(i, true)) {
			para.push(lines[i]);
			i++;
		}
		const text = para.map((l) => l.replace(/^ {0,3}/, "")).join("\n");
		const block = createBlock("paragraph", {}, parseInline(text));
		ranges.push({ id: block.id, from, to: i - 1 });
		blocks.push(block);
	}
	if (styles.size) {
		blocks.forEach((block, n) => {
			if (!block.content) return;
			const r = ranges[n];
			for (let line = r.to; line >= r.from; line--) {
				const style = styles.get(line);
				if (style) {
					blocks[n] = { ...block, props: { ...block.props, ...style } };
					break;
				}
			}
		});
	}
	return { blocks: blocks.map(readExtended), ranges };
}

/* ------------------------------------------------------------------ */
/* Serialize                                                           */
/* ------------------------------------------------------------------ */

export const serializeContext: SerializeContext = {
	inline: (runs) => serializeInline(runs ?? []),
	inlineHtml: (runs) => runsToHtml(runs ?? [], false, "html", "<br>"),
	escapeHtml,
};

export interface LineRange {
	id: string;
	/** First line (0-based) of the block in the serialized text. */
	from: number;
	/** Last line (inclusive). */
	to: number;
}

export interface SerializeResult {
	markdown: string;
	ranges: LineRange[];
}

/** Lossless ```block:<type> fenced-JSON form of a block (default for custom blocks). */
export function toFencedJson(block: Block): string {
	const data: Record<string, unknown> = { props: block.props };
	if (block.content) data.content = block.content;
	return `\`\`\`block:${block.type}\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

function serializeBlock(block: Block): string {
	const schema = getSchema(block.type);
	if (schema) return schema.toMarkdown(block, serializeContext);
	// Unknown block: keep it losslessly as fenced JSON.
	return toFencedJson(block);
}

/** Number of lines in `text` (same as `text.split("\n").length`). */
function countLines(text: string): number {
	let lines = 1;
	for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
		lines++;
	return lines;
}

/** One block's serialized text in its list context. */
interface BlockText {
	text: string;
	/** Number of lines in `text`. */
	lines: number;
	/** List items: the column where the content of nested items starts. */
	column: number;
}

type ListSpec = NonNullable<BlockSchema["list"]>;

/**
 * Serialize a block at the given list position. `ordinal` and `pad` (the
 * indentation width of a nested list item) only matter for list items.
 */
type RenderBlock = (
	block: Block,
	schema: BlockSchema | undefined,
	ordinal: number,
	pad: number,
) => BlockText;

/** Escaped lines of a list item's text, without its marker and indentation. */
function listBody(block: Block, schema: BlockSchema): string[] {
	const body =
		schema.toMarkdown(block, serializeContext) + blockStyleComment(block);
	return escapeLineStarts(body).split("\n");
}

function listItem(
	block: Block,
	list: ListSpec,
	body: string[],
	ordinal: number,
	padWidth: number,
): BlockText {
	const pad = " ".repeat(padWidth);
	const marker = list.marker(block, ordinal);
	const hang = " ".repeat(pad.length + marker.length + 1);
	const [first, ...rest] = body;
	const text = [`${pad}${marker} ${first}`, ...rest.map((l) => hang + l)]
		.join("\n")
		.replace(/[ \t]+$/gm, "");
	return {
		text,
		lines: countLines(text),
		column: pad.length + marker.length + 1,
	};
}

const renderBlock: RenderBlock = (block, schema, ordinal, pad) => {
	if (schema?.list)
		return listItem(block, schema.list, listBody(block, schema), ordinal, pad);
	const text = serializeBlock(block) + blockStyleComment(block);
	return { text, lines: countLines(text), column: 0 };
};

/** Serialized document before the final join. */
export interface MarkdownLayout {
	/** Block texts interleaved with separators; joined (plus "\n") they form the Markdown. */
	parts: string[];
	/** Source line range of each block, in block order. */
	ranges: LineRange[];
	/** Number of lines of the joined Markdown (its count of "\n"). */
	lines: number;
}

/** Lay blocks out as Markdown: list numbering, nesting and blank lines. */
function layoutBlocks(blocks: Block[], render: RenderBlock): MarkdownLayout {
	const ordinals = listOrdinals(blocks);
	const parts: string[] = [];
	const ranges: LineRange[] = [];
	let line = 0;
	// For list nesting: the column at which each level's content starts.
	const columns: number[] = [];
	let prev: Block | undefined;
	for (let index = 0; index < blocks.length; index++) {
		const block = blocks[index];
		const schema = getSchema(block.type);
		let out: BlockText;
		if (schema?.list) {
			const level = Math.min(indentOf(block), columns.length);
			columns.length = level;
			out = render(
				block,
				schema,
				ordinals[index],
				level > 0 ? columns[level - 1] : 0,
			);
			columns[level] = out.column;
		} else {
			columns.length = 0;
			out = render(block, schema, 0, 0);
		}
		const tight = prev && isTight(prev, block);
		if (parts.length > 0) {
			parts.push(tight ? "\n" : "\n\n");
			line += tight ? 1 : 2;
		}
		ranges.push({ id: block.id, from: line, to: line + out.lines - 1 });
		parts.push(out.text);
		line += out.lines - 1;
		prev = block;
	}
	// The joined text is empty only for a single empty block (or none);
	// otherwise it is followed by a final newline.
	const empty = parts.length === 0 || (parts.length === 1 && parts[0] === "");
	return { parts, ranges, lines: empty ? 0 : line + 1 };
}

/** Join a layout into the final Markdown text. */
export function joinLayout(layout: MarkdownLayout): string {
	const markdown = layout.parts.join("");
	return markdown ? `${markdown}\n` : "";
}

export function serializeWithMap(blocks: Block[]): SerializeResult {
	const layout = layoutBlocks(blocks, renderBlock);
	return { markdown: joinLayout(layout), ranges: layout.ranges };
}

/** The old and new ends of a splice with an unchanged prefix and suffix. */
export interface BlockSpan {
	start: number;
	oldEnd: number;
	newEnd: number;
}

export function changedSpan(
	before: readonly Block[],
	after: readonly Block[],
): BlockSpan {
	let start = 0;
	let oldEnd = before.length;
	let newEnd = after.length;
	while (start < oldEnd && start < newEnd && before[start] === after[start])
		start++;
	while (
		oldEnd > start &&
		newEnd > start &&
		before[oldEnd - 1] === after[newEnd - 1]
	) {
		oldEnd--;
		newEnd--;
	}
	return { start, oldEnd, newEnd };
}

interface LineInfo {
	schema: BlockSchema | undefined;
	/** Lines of the block's own text (list items: of the body). */
	lines: number;
	list: boolean;
}

interface CacheEntry {
	/** The schema the text was produced with (re-registering a type invalidates it). */
	schema: BlockSchema | undefined;
	/** Last text produced for the block. */
	text?: BlockText;
	/** List items: escaped body lines, and the context `text` was assembled for. */
	body?: string[];
	ordinal?: number;
	pad?: number;
}

/**
 * Incremental Markdown serializer. Remembers each block's text by block
 * object (and, for list items, by its number and indentation), so after a
 * small change only the changed blocks are serialized again. The output is
 * identical to `serializeWithMap`.
 *
 * Blocks must be treated as immutable once serialized, as the editor store
 * does: change a block by replacing the object, never by mutating it.
 */
export class MarkdownCache {
	private entries = new WeakMap<Block, CacheEntry>();

	private render: RenderBlock = (block, schema, ordinal, pad) => {
		let entry = this.entries.get(block);
		if (!entry || entry.schema !== schema) {
			entry = { schema };
			this.entries.set(block, entry);
		}
		if (schema?.list) {
			if (entry.text && entry.ordinal === ordinal && entry.pad === pad)
				return entry.text;
			entry.body ??= listBody(block, schema);
			entry.ordinal = ordinal;
			entry.pad = pad;
			entry.text = listItem(block, schema.list, entry.body, ordinal, pad);
			return entry.text;
		}
		entry.text ??= renderBlock(block, schema, ordinal, pad);
		return entry.text;
	};

	/** Lay out the document, re-serializing only blocks not seen before. */
	layout(blocks: Block[]): MarkdownLayout {
		return layoutBlocks(blocks, this.render);
	}

	/** Line facts used by `lineCount`, per block object. */
	private lineInfos = new WeakMap<Block, LineInfo>();
	private counted: { blocks: readonly Block[]; total: number } | null = null;
	private lineEdit: {
		blocks: readonly Block[];
		prefix: number;
		suffix: number;
	} | null = null;

	/** Accumulate the unchanged edges while the status bar's count is deferred. */
	noteLineEdit(before: Block[], after: Block[], span: BlockSpan): void {
		const counted = this.counted;
		if (!counted) return;
		const pending = this.lineEdit;
		const { start, oldEnd, newEnd } = span;
		if (start === oldEnd && start === newEnd) {
			if (counted.blocks === before) counted.blocks = after;
			else if (pending?.blocks === before) pending.blocks = after;
			return;
		}
		const suffix = before.length - oldEnd;
		if (counted.blocks === before) {
			this.lineEdit = { blocks: after, prefix: start, suffix };
		} else if (pending?.blocks === before) {
			pending.blocks = after;
			pending.prefix = Math.min(pending.prefix, start);
			pending.suffix = Math.min(pending.suffix, suffix);
		}
	}

	/** The block's line facts, recomputed if its schema changed. */
	private freshLines(block: Block): LineInfo {
		const schema = getSchema(block.type);
		let info = this.lineInfos.get(block);
		if (info && info.schema === schema) return info;
		let entry = this.entries.get(block);
		if (!entry || entry.schema !== schema) {
			entry = { schema };
			this.entries.set(block, entry);
		}
		let lines: number;
		if (schema?.list) {
			// A list item has as many lines as its body, whatever its number.
			entry.body ??= listBody(block, schema);
			lines = entry.body.length;
		} else {
			entry.text ??= renderBlock(block, schema, 0, 0);
			lines = entry.text.lines;
		}
		info = { schema, lines, list: Boolean(schema?.list) };
		this.lineInfos.set(block, info);
		return info;
	}

	/** The line facts last counted for the block. */
	private countedLines(block: Block): LineInfo {
		return this.lineInfos.get(block) ?? this.freshLines(block);
	}

	/**
	 * Lines block `i` adds to the layout: its own lines after the first,
	 * plus the separator before it. `fresh` re-checks the block's schema.
	 */
	private contribution(blocks: readonly Block[], i: number, fresh: boolean) {
		const block = blocks[i];
		const info = fresh ? this.freshLines(block) : this.countedLines(block);
		if (i === 0) return info.lines - 1;
		const prev = blocks[i - 1];
		const tight = isTight(prev, block, this.countedLines(prev).list, info.list);
		return info.lines - 1 + (tight ? 1 : 2);
	}

	/**
	 * The number of lines of the Markdown (`layout(blocks).lines`) without
	 * laying the document out. Known edits provide the changed range. Other
	 * snapshots are compared with the last counted array.
	 */
	lineCount(blocks: Block[]): number {
		const n = blocks.length;
		// Zero or one block: the text may be empty (zero lines).
		if (n <= 1) return layoutBlocks(blocks, this.render).lines;
		const last = this.counted;
		if (last?.blocks === blocks) return last.total + 1;
		let total = 0;
		if (last && last.blocks.length > 1) {
			const prev = last.blocks;
			const m = prev.length;
			const pending = this.lineEdit;
			const { start, oldEnd, newEnd } =
				pending?.blocks === blocks
					? {
							start: pending.prefix,
							oldEnd: m - pending.suffix,
							newEnd: n - pending.suffix,
						}
					: changedSpan(prev, blocks);
			total = last.total;
			// The block after a changed range has a new neighbour: count it too.
			for (let i = start; i <= Math.min(oldEnd, m - 1); i++)
				total -= this.contribution(prev, i, false);
			for (let i = start; i <= Math.min(newEnd, n - 1); i++)
				total += this.contribution(blocks, i, i < newEnd);
		} else {
			for (let i = 0; i < n; i++) total += this.contribution(blocks, i, true);
		}
		this.counted = { blocks, total };
		this.lineEdit = null;
		return total + 1;
	}

	serialize(blocks: Block[]): SerializeResult {
		const layout = this.layout(blocks);
		return { markdown: joinLayout(layout), ranges: layout.ranges };
	}
}

function isTight(
	a: Block,
	b: Block,
	aList = Boolean(getSchema(a.type)?.list),
	bList = Boolean(getSchema(b.type)?.list),
) {
	if (!aList || !bList) return false;
	// Different list kinds at the root level need a blank line to separate.
	if (a.type !== b.type && indentOf(b) === 0 && indentOf(a) === 0) {
		const ordered = (t: string) => t === "numbered";
		return ordered(a.type) === ordered(b.type);
	}
	return true;
}

export function serializeMarkdown(blocks: Block[]): string {
	return serializeWithMap(blocks).markdown;
}

/* ------------------------------------------------------------------ */
/* HTML                                                                */
/* ------------------------------------------------------------------ */

/** A style of the document may move in the first line already: that far more. */
const addIndent = (css: string, own?: string) => {
	const first = Number(own?.match(/text-indent:\s*([\d.]+)em/)?.[1]);
	return first
		? css.replace(
				/text-indent: ([\d.]+)em/,
				(_, more) => `text-indent: ${first + Number(more)}em`,
			)
		: css;
};

/** To-dos and bullets are lists of their own: only the ones have a mark to draw. */
export const listKind = (type: string) =>
	type === "numbered" ? "ol" : type === "todo" ? "task" : "ul";

/** For a page that shows the document, not for the clipboard or a file: see `toView`. */
export interface AsView {
	/** Default "en". */
	locale?: string;
	/** A comment with its id where each block begins: for `layout/measure.ts`. */
	marked?: boolean;
}

const inlineView = (runs?: Run[]) =>
	runsToHtml(runs ?? [], false, "view", "<br>");

/** A block, by where it stands. */
interface Place {
	blocks: readonly Block[];
	index: number;
}

/** Shown as they are until what draws them is loaded: `BlockSchema.load`. */
const waiting = new Map<string, { view: AsView } & Place>();
let waits = 0;

/** Draws those that are in there, now or as soon as it can be. */
export function drawWaiting(root: ParentNode, done: () => void) {
	for (const el of root.querySelectorAll<HTMLElement>("[data-fo-wait]")) {
		const found = waiting.get(el.dataset.foWait ?? "");
		const schema = found && getSchema(found.blocks[found.index].type);
		if (!found || !schema) continue;
		const draw = () => {
			// The HTML may be kept, and put on the page once more: `waiting` stays.
			if (el.parentNode) el.outerHTML = htmlOf(schema, found, found.view);
		};
		const loading = schema.load?.(found.blocks[found.index]);
		if (!loading) draw();
		else
			loading.then(
				() => {
					if (!el.isConnected || schema.load?.(found.blocks[found.index]))
						return;
					draw();
					done();
				},
				// It stays as it is.
				() => {},
			);
	}
}

/** One block. On a page, one that is damaged leaves only its place empty. */
function htmlOf(
	schema: BlockSchema,
	{ blocks, index }: Place,
	view: AsView | undefined,
): string {
	const block = blocks[index];
	if (!view) return schema.toHtml(block, serializeContext);
	const context = {
		...serializeContext,
		inlineHtml: inlineView,
		locale: view.locale ?? "en",
		blocks,
		index,
	};
	try {
		const html = schema.toView
			? schema.toView(block, context)
			: schema.toHtml(block, context);
		if (typeof document === "undefined" || !schema.load?.(block)) return html;
		const key = String(++waits);
		waiting.set(key, { blocks, index, view });
		return `<div data-fo-wait="${key}">${html}</div>`;
	} catch (error) {
		if (isLimit(error)) throw error;
		// Whoever reads the page gets the rest of it.
		globalThis.console?.error("[folio] a block cannot be shown", error);
		return schema.list ? "" : "<div></div>";
	}
}

interface OpenList {
	tag: string;
	kind: string;
	indent: number;
	/** The number of its last item. */
	last: number;
}

/** Holds the inner list where the outer one was closed; it is no item itself. */
const GOES_ON = '<li class="goes-on" style="list-style-type:none">';

export function serializeHtml(blocks: Block[], view?: AsView): string {
	const out: string[] = [];
	const stack: OpenList[] = [];
	/** Those that were open where something lies over the text. */
	let paused: OpenList[] = [];
	const closeLists = (toIndent: number, keep?: string) => {
		while (stack.length) {
			const top = stack[stack.length - 1];
			if (top.indent < toIndent) break;
			if (top.indent === toIndent && top.kind === keep) break;
			out.push(`</li></${top.tag}>`);
			stack.pop();
		}
	};
	const ordinals = listOrdinals(blocks, true);
	/** What blocks know of each other: a drawing between two steps is not there. */
	const text = blocks.filter((block) => !floats(block));
	let place = 0;
	const openList = (list: OpenList, start: number) => {
		const from = list.tag === "ol" && start !== 1 ? ` start="${start}"` : "";
		const cls = list.kind === "task" ? ' class="task-list"' : "";
		out.push(`<${list.tag}${from}${cls}>`);
		stack.push(list);
	};
	const mark = (block: Block) =>
		view?.marked ? `<!--${encodeURIComponent(block.id)}-->` : "";
	blocks.forEach((block, index) => {
		const schema = getSchema(block.type);
		const at = floats(block)
			? { blocks: [block], index: 0 }
			: { blocks: text, index: place++ };
		if (schema?.list) {
			const indent = indentOf(block);
			const kind = listKind(block.type);
			const tag = kind === "ol" ? "ol" : "ul";
			// The outer ones go on with an item that is not seen: it has the number
			// of the last one, so that the next has the one after it.
			for (const list of paused) {
				if (list.indent >= indent) break;
				openList(list, list.last);
				out.push(GOES_ON);
			}
			paused = [];
			closeLists(indent, kind);
			const top = stack[stack.length - 1];
			if (top && top.indent === indent) out.push("</li>");
			else openList({ tag, kind, indent, last: 0 }, ordinals[index]);
			stack[stack.length - 1].last = ordinals[index];
			const css = blockStyleCss(block);
			out.push(
				`<li${css ? ` style="${css}"` : ""}>${mark(block)}${htmlOf(schema, at, view)}`,
			);
			return;
		}
		if (!floats(block)) paused = [];
		else if (stack.length) paused = [...stack];
		closeLists(0);
		if (!schema) return;
		const html = htmlOf(schema, at, view);
		if (view?.marked) out.push(mark(block));
		const css = blockStyleCss(block);
		// After the type's own: what was set on this one block counts.
		out.push(
			css
				? html.replace(
						/^<(\w+)(?: style="([^"]*)")?/,
						(_, tag, own) =>
							`<${tag} style="${own ? `${own};` : ""}${addIndent(css, own)}"`,
					)
				: html,
		);
	});
	closeLists(0);
	return out.join("\n");
}

/* ------------------------------------------------------------------ */
/* Utilities                                                           */
/* ------------------------------------------------------------------ */

export function plainTextOf(block: Block): string {
	const schema = getSchema(block.type);
	if (schema?.plainText) return schema.plainText(block);
	return textOf(block.content);
}

/** Words for CJK-aware counting: each CJK char counts as one word. */
export function countWords(text: string): number {
	const cjk = text.match(/[㐀-鿿豈-﫿぀-ヿ가-힯]/g);
	const latin = text
		.replace(/[㐀-鿿豈-﫿぀-ヿ가-힯]/g, " ")
		.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu);
	return (cjk?.length ?? 0) + (latin?.length ?? 0);
}
