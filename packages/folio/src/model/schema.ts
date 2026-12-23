import { floats } from "./sticker";
import type { Block, BlockProps, Run } from "./types";

/**
 * Pure (React-free) description of a block type: how it behaves while
 * editing and how it converts to / from Markdown and HTML.
 *
 * Register a new block type with `registerSchema` (and a matching view with
 * `registerBlockView`) to extend the editor.
 */
export interface BlockSchema<P extends BlockProps = BlockProps> {
	type: string;
	/** Whether the block holds editable inline content (`block.content`). */
	content: boolean;
	defaults(): P;
	/** Enter at the end of the block creates another block of this type. */
	continueOnEnter?: boolean;
	/** Enter in an empty block of this type turns it into a paragraph. */
	exitOnEmptyEnter?: boolean;
	/** Supports Tab / Shift+Tab nesting through `props.indent`. */
	indentable?: boolean;
	/** List item: `marker` renders the Markdown bullet for this block. */
	list?: { marker(block: Block<P>, ordinal: number): string };
	/** Serialize to Markdown. List items return only their inline text. */
	toMarkdown(block: Block<P>, ctx: SerializeContext): string;
	/** Serialize to HTML for export / clipboard. */
	toHtml(block: Block<P>, ctx: SerializeContext): string;
	/** Block-level Markdown parsers, tried in priority order (higher first). */
	parsers?: MarkdownBlockParser[];
	/** Plain-text projection used for counting and search. */
	plainText?(block: Block<P>): string;
}

export interface SerializeContext {
	inline(runs?: Run[]): string;
	inlineHtml(runs?: Run[]): string;
	escapeHtml(text: string): string;
}

export interface ParseContext {
	parseInline(src: string): Run[];
	parseBlocks(markdown: string): Block[];
	createBlock(type: string, props?: BlockProps, content?: Run[]): Block;
}

export interface MarkdownBlockParser {
	priority: number;
	/**
	 * Try to parse block(s) starting at `lines[index]`. Return the produced
	 * blocks and the index of the first unconsumed line, or `null`.
	 */
	parse(
		lines: string[],
		index: number,
		ctx: ParseContext,
	): { blocks: Block[]; next: number; spans?: number[] } | null;
	/** Whether this construct can interrupt a running paragraph. */
	interruptsParagraph?: boolean;
}

const schemas = new Map<string, BlockSchema>();

export function registerSchema<P extends BlockProps>(schema: BlockSchema<P>) {
	schemas.set(schema.type, schema as unknown as BlockSchema);
}

export function getSchema(type: string): BlockSchema | undefined {
	return schemas.get(type);
}

export function allSchemas(): BlockSchema[] {
	return [...schemas.values()];
}

let counter = 0;
export function newId(): string {
	counter = (counter + 1) % 1_000_000;
	return `b${Date.now().toString(36)}${counter.toString(36)}${Math.random()
		.toString(36)
		.slice(2, 6)}`;
}

export function createBlock(
	type: string,
	props: BlockProps = {},
	content?: Run[],
): Block {
	const schema = getSchema(type);
	const block: Block = {
		id: newId(),
		type,
		props: { ...(schema?.defaults() ?? {}), ...props },
	};
	if (schema?.content ?? true) block.content = content ?? [];
	return block;
}

export function hasContent(block: Block): boolean {
	return getSchema(block.type)?.content ?? Array.isArray(block.content);
}

export function indentOf(block: Block): number {
	const value = block.props.indent;
	return typeof value === "number" ? value : 0;
}

export function isListBlock(block: Block | undefined): boolean {
	return Boolean(block && getSchema(block.type)?.list);
}

/**
 * Ordinal of each list item among its siblings (same indent, same type,
 * uninterrupted). Non-list blocks get 0. With `through`, a sticker over the
 * text does not interrupt a list, as readers see it; in Markdown it does.
 */
export function listOrdinals(blocks: Block[], through = false): number[] {
	const out: number[] = [];
	// stack[level] = { type, count }
	let stack: Array<{ type: string; count: number }> = [];
	for (const block of blocks) {
		if (!isListBlock(block)) {
			if (!through || !floats(block)) stack = [];
			out.push(0);
			continue;
		}
		const level = indentOf(block);
		stack = stack.slice(0, level + 1);
		const current = stack[level];
		if (current && current.type === block.type) {
			current.count++;
		} else {
			const start = Number(block.props.start);
			stack[level] = {
				type: block.type,
				count: Number.isFinite(start) && start > 0 ? start : 1,
			};
		}
		out.push(stack[level].count);
	}
	return out;
}
