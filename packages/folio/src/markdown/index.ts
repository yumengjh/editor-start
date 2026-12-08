import { escapeHtml, runsToHtml, textOf } from "../model/inline";
import {
	allSchemas,
	createBlock,
	getSchema,
	indentOf,
	listOrdinals,
	type MarkdownBlockParser,
	type ParseContext,
	type SerializeContext,
} from "../model/schema";
import type { Block, BlockProps, Run } from "../model/types";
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
		const end = lines.findIndex((l, i) => i > index && /^```\s*$/.test(l));
		if (end === -1) return null;
		try {
			const data = JSON.parse(lines.slice(index + 1, end).join("\n")) as {
				props?: BlockProps;
				content?: Run[];
			};
			const block = createBlock(open[1], data.props ?? {}, data.content);
			if (!data.content && !getSchema(open[1])) delete block.content;
			return { blocks: [block], next: end + 1 };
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

/** The block's style comment, or "" (only text blocks carry one). */
export function blockStyleComment(block: Block): string {
	if (!block.content) return "";
	const { align, lineHeight } = block.props as BlockStyle;
	const parts: string[] = [];
	const indent = textIndent(block);
	if (indent) parts.push(`indent: ${indent}`);
	if (align && ALIGNS.has(align) && align !== "left")
		parts.push(`align: ${align}`);
	if (lineHeight && lineHeight > 0) parts.push(`line-height: ${lineHeight}`);
	return parts.length ? ` <!-- ${parts.join("; ")} -->` : "";
}

/** Inline CSS for a text block's alignment and line height. */
export function blockStyleCss(block: Block): string {
	const { align, lineHeight } = block.props as BlockStyle;
	const parts: string[] = [];
	const indent = textIndent(block);
	if (indent) parts.push(`margin-left: ${indent * 2}em`);
	if (align && ALIGNS.has(align) && align !== "left")
		parts.push(`text-align: ${align}`);
	if (lineHeight && lineHeight > 0)
		parts.push(`line-height: ${Number(lineHeight)}`);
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

/** Parse, also reporting which source lines produced each block. */
export function parseWithMap(markdown: string): {
	blocks: Block[];
	ranges: LineRange[];
} {
	const parsers = [customFenceParser, ...sortedParsers()];
	const ctx: ParseContext = {
		parseInline: (src) => parseInline(src),
		parseBlocks: (src) => parseMarkdown(src),
		createBlock,
	};
	const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
	const styles = extractStyles(lines);
	const blocks: Block[] = [];
	const ranges: LineRange[] = [];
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
	return { blocks, ranges };
}

/* ------------------------------------------------------------------ */
/* Serialize                                                           */
/* ------------------------------------------------------------------ */

export const serializeContext: SerializeContext = {
	inline: (runs) => serializeInline(runs ?? []),
	inlineHtml: (runs) => runsToHtml(runs ?? []).replace(/\n/g, "<br>"),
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

export function serializeWithMap(blocks: Block[]): SerializeResult {
	const ordinals = listOrdinals(blocks);
	const parts: string[] = [];
	const ranges: LineRange[] = [];
	let line = 0;
	// For list nesting: the column at which each level's content starts.
	let columns: number[] = [];
	let prev: Block | undefined;

	blocks.forEach((block, index) => {
		const schema = getSchema(block.type);
		let text: string;
		if (schema?.list) {
			const level = Math.min(indentOf(block), columns.length);
			columns = columns.slice(0, level);
			const pad = " ".repeat(level > 0 ? columns[level - 1] : 0);
			const marker = schema.list.marker(block, ordinals[index]);
			const body =
				schema.toMarkdown(block, serializeContext) + blockStyleComment(block);
			const hang = " ".repeat(pad.length + marker.length + 1);
			const [first, ...rest] = escapeLineStarts(body).split("\n");
			text = [`${pad}${marker} ${first}`, ...rest.map((l) => hang + l)]
				.join("\n")
				.replace(/[ \t]+$/gm, "");
			columns[level] = pad.length + marker.length + 1;
		} else {
			columns = [];
			text = serializeBlock(block) + blockStyleComment(block);
		}
		const tight = prev && isTight(prev, block);
		if (parts.length > 0) {
			parts.push(tight ? "\n" : "\n\n");
			line += tight ? 1 : 2;
		}
		const lineCount = text.split("\n").length;
		ranges.push({ id: block.id, from: line, to: line + lineCount - 1 });
		parts.push(text);
		line += lineCount - 1;
		prev = block;
	});
	const markdown = parts.join("");
	return { markdown: markdown ? `${markdown}\n` : "", ranges };
}

function isTight(a: Block, b: Block) {
	const sa = getSchema(a.type);
	const sb = getSchema(b.type);
	if (!sa?.list || !sb?.list) return false;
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

export function serializeHtml(blocks: Block[]): string {
	const out: string[] = [];
	const stack: Array<{ tag: string; indent: number }> = [];
	const closeLists = (toIndent: number, keep?: string) => {
		while (stack.length) {
			const top = stack[stack.length - 1];
			if (top.indent < toIndent) break;
			if (top.indent === toIndent && top.tag === keep) break;
			out.push(`</li></${top.tag}>`);
			stack.pop();
		}
	};
	const ordinals = listOrdinals(blocks);
	blocks.forEach((block, index) => {
		const schema = getSchema(block.type);
		if (schema?.list) {
			const indent = indentOf(block);
			const tag = block.type === "numbered" ? "ol" : "ul";
			closeLists(indent, tag);
			const top = stack[stack.length - 1];
			if (top && top.indent === indent) {
				out.push("</li>");
			} else {
				const start =
					tag === "ol" && ordinals[index] !== 1
						? ` start="${ordinals[index]}"`
						: "";
				const cls = block.type === "todo" ? ' class="task-list"' : "";
				out.push(`<${tag}${start}${cls}>`);
				stack.push({ tag, indent });
			}
			const css = blockStyleCss(block);
			out.push(
				`<li${css ? ` style="${css}"` : ""}>${schema.toHtml(block, serializeContext)}`,
			);
			return;
		}
		closeLists(0);
		if (!schema) return;
		const html = schema.toHtml(block, serializeContext);
		const css = blockStyleCss(block);
		out.push(css ? html.replace(/^<(\w+)/, `<$1 style="${css}"`) : html);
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
