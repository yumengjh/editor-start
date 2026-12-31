import type { PageWords } from "../layout/follow";
import { textOf } from "./inline";
import type { PageTool } from "./pageTool";
import type { BlockTool } from "./tool";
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
	/**
	 * It lies over the text and is not part of its order: it takes no room, lists
	 * count on across it, and the caret passes it by. Draw it out of the flow
	 * (`position: absolute`), around the line it is at. In HTML give its element
	 * the class `floats`, so that the preview knows as well.
	 */
	floats?(block: Block<P>): boolean;
	/**
	 * Of one that floats: puts what is in `element`, its own HTML, at the words it
	 * belongs to. Called where a script runs, and again whenever the text there
	 * moved. What it needs for that, `words.at()`, it has kept in its props. In
	 * the editor the view does the same (`follow` of what `render` returns).
	 */
	follow?(element: HTMLElement, block: Block<P>, words: PageWords): void;
	/**
	 * Class names for the whole page that the document is on, for a block that is
	 * about that, such as its background: for the element that scrolls in the
	 * editor and in its preview, and for the root of the renderer. Of several
	 * blocks of one type the last counts.
	 */
	pageClass?(block: Block<P>): string;
	/** Serialize to Markdown. List items return only their inline text. */
	toMarkdown(block: Block<P>, ctx: SerializeContext): string;
	/** Serialize to HTML for export / clipboard. */
	toHtml(block: Block<P>, ctx: SerializeContext): string;
	/**
	 * HTML for a page that shows the document as the editor does, with your
	 * stylesheet but without your script: the preview and the renderer. Without
	 * it, `toHtml`, which has to do where there is no stylesheet either.
	 */
	toView?(block: Block<P>, ctx: ViewContext): string;
	/**
	 * What has to be loaded before `toView` can draw this one, such as a large
	 * library that few documents need; undefined: nothing, or it is there. In a
	 * browser the preview shows what `toView` gives until then, and asks again.
	 * Whoever makes HTML on a server waits first: `await loadBlocks(blocks)`.
	 */
	load?(block: Block<P>): Promise<unknown> | undefined;
	/**
	 * What is wrong with one that cannot be shown as it is meant, in English and
	 * so that it can be put right: where, and what is expected there. An agent
	 * that writes such a block is told, and nothing is changed. People may.
	 */
	wrong?(block: Block<P>): string | undefined;
	/** Block-level Markdown parsers, tried in priority order (higher first). */
	parsers?: MarkdownBlockParser[];
	/** Plain-text projection used for counting and search. */
	plainText?(block: Block<P>): string;
	/** The pictures in it, for whoever keeps pictures somewhere else. */
	pictures?: BlockPictures<P>;
	/**
	 * What is in it, in English, for agents: for a block whose Markdown is data
	 * that nobody can read, such as the points of a drawing. They get this in place
	 * of the Markdown, and what they give back unchanged is the block as it was;
	 * they change it with its `tools`. Empty: they get the Markdown.
	 */
	describe?(block: Block<P>): Described[];
	/** What agents can do with such blocks, besides reading and writing its Markdown. */
	tools?: BlockTool<P>[];
	/** Those that put something beside words: only where there is a page. */
	pageTools?: PageTool<P>[];
	/** Of to-dos, where a plugin gives them more than a tick. */
	tasks?: TaskRules;
}

export interface Described {
	/**
	 * What its tools call it. Where it is on the page is told as well, if the view
	 * and `toHtml` have it as `data-id` of an element.
	 */
	id?: string;
	/** In one line: "note (yellow): buy milk". */
	text: string;
}

export interface BlockPictures<P extends BlockProps = BlockProps> {
	/** Their addresses. Not what only stands in until a picture is stored. */
	of(block: Block<P>): string[];
	/** The props with `to` wherever `from` was, also what stood in; null: nowhere. */
	swap(block: Block<P>, from: string, to: string): Partial<P> | null;
}

/**
 * What agents may ask of all to-dos of a document and say about one, by whoever
 * adds dates and the like. Without it there are only to-dos in the text.
 */
export interface TaskRules {
	/** Those of a list, in its order, as plain data; `todo` is the id of the block. */
	list(
		blocks: readonly Block[],
		asked: { view: string; done: boolean; today: string },
	): ({ todo: string; text: string } & BlockProps)[];
	/** What is said about one as its props: `null` takes one away. Text: what is wrong. */
	props(said: BlockProps): BlockProps | string;
}

export interface SerializeContext {
	inline(runs?: Run[]): string;
	inlineHtml(runs?: Run[]): string;
	escapeHtml(text: string): string;
}

export interface ViewContext extends SerializeContext {
	/** What words and dates are to be written in: "zh", "en". */
	locale: string;
	/**
	 * What stands around the block, and where it is among them: the document, or
	 * a part of a long one that has all that is indented beneath the block.
	 * What lies over the text is not among them.
	 */
	blocks: readonly Block[];
	index: number;
}

export interface ParseContext {
	parseInline(src: string): Run[];
	parseBlocks(markdown: string): Block[];
	createBlock(type: string, props?: BlockProps, content?: Run[]): Block;
	/**
	 * Nothing of the document has been read yet, and this is the document itself,
	 * not what is inside a quote: for what stands only at the top of a file.
	 */
	readonly atStart: boolean;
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
	/**
	 * For a syntax of your own: a pasted text without formatting that has this is
	 * read as Markdown. Else each of its lines may become a paragraph. Not needed
	 * for what is between ``` and for inline pieces, which are found by themselves.
	 */
	sign?: RegExp;
}

/**
 * Changes to a block type that exists already, such as a date on every to-do.
 * Each function gets what the type itself would do and returns what to do
 * instead. Blocks are values: return a new one, never change the given one.
 */
export interface SchemaExtension<P extends BlockProps = BlockProps> {
	/** Props a new block of this type has besides its own. */
	defaults?(): Partial<P>;
	/** `markdown`: what the type writes. For a list item only its text. */
	toMarkdown?(markdown: string, block: Block<P>, ctx: SerializeContext): string;
	/**
	 * A block just read from Markdown, to take back out of its text what
	 * `toMarkdown` put there. It may be asked twice about the same block.
	 */
	fromMarkdown?(block: Block<P>): Block<P>;
	/** `html`: what the type writes. For a list item what is inside the `<li>`. */
	toHtml?(html: string, block: Block<P>, ctx: SerializeContext): string;
	/** The same for `toView`. Without it `toHtml` is asked here as well. */
	toView?(html: string, block: Block<P>, ctx: ViewContext): string;
	/** `text`: what the type counts as its text, for searching and counting. */
	plainText?(text: string, block: Block<P>): string;
	/**
	 * Enter made `created` out of the end of `from`. Returns the props it should
	 * have; without this only its own defaults, level and alignment.
	 */
	split?(created: Block<P>, from: Block<P>): Partial<P>;
	/** For `todo`: see {@link TaskRules}. */
	tasks?: TaskRules;
}

/** The types as they were registered, and what was added to them since. */
const originals = new Map<string, BlockSchema>();
const extensions = new Map<string, SchemaExtension[]>();
/** The two together: what everyone asks for. */
const schemas = new Map<string, BlockSchema>();

/** Asked for with every change, also of the selection. */
let pageClasses = new WeakMap<readonly Block[], string>();

const extensionsOf = (type: string) => [
	...(extensions.get(type) ?? []),
	...(extensions.get("*") ?? []),
];

function extended(schema: BlockSchema): BlockSchema {
	const added = extensionsOf(schema.type);
	if (!added.length) return schema;
	const text = (block: Block) =>
		schema.plainText ? schema.plainText(block) : textOf(block.content);
	return {
		...schema,
		tasks: added.reduce((rules, e) => e.tasks ?? rules, schema.tasks),
		defaults: () =>
			Object.assign(schema.defaults(), ...added.map((e) => e.defaults?.())),
		toMarkdown: (block, ctx) =>
			added.reduce(
				(markdown, e) => e.toMarkdown?.(markdown, block, ctx) ?? markdown,
				schema.toMarkdown(block, ctx),
			),
		toHtml: (block, ctx) =>
			added.reduce(
				(html, e) => e.toHtml?.(html, block, ctx) ?? html,
				schema.toHtml(block, ctx),
			),
		toView: (block, ctx) =>
			added.reduce(
				(html, e) =>
					(e.toView
						? e.toView(html, block, ctx)
						: e.toHtml?.(html, block, ctx)) ?? html,
				schema.toView?.(block, ctx) ?? schema.toHtml(block, ctx),
			),
		plainText: (block) =>
			added.reduce((all, e) => e.plainText?.(all, block) ?? all, text(block)),
	};
}

function refresh(type: string) {
	pageClasses = new WeakMap();
	// A new object: texts cached for the old one are made again.
	for (const [name, schema] of originals)
		if (type === "*" || type === name) schemas.set(name, extended(schema));
}

export function registerSchema<P extends BlockProps>(schema: BlockSchema<P>) {
	originals.set(schema.type, schema as unknown as BlockSchema);
	refresh(schema.type);
}

/**
 * Change how a registered type (or with `"*"` every type) is written, read and
 * split, without replacing it. The type may also be registered later. Returns
 * a function that takes the change back.
 */
export function extendSchema<P extends BlockProps = BlockProps>(
	type: string,
	extension: SchemaExtension<P>,
): () => void {
	const added = extension as unknown as SchemaExtension;
	extensions.set(type, [...(extensions.get(type) ?? []), added]);
	refresh(type);
	return () => {
		const rest = (extensions.get(type) ?? []).filter((e) => e !== added);
		if (rest.length) extensions.set(type, rest);
		else extensions.delete(type);
		refresh(type);
	};
}

/** What the extensions make of a block just read from Markdown. */
export function readExtended(block: Block): Block {
	let next = block;
	for (const e of extensionsOf(block.type))
		next = e.fromMarkdown?.(next) ?? next;
	return next === block ? block : { ...next, id: block.id };
}

/** The block that Enter made, with the props the extensions want on it. */
export function splitExtended(created: Block, from: Block): Block {
	if (created.type !== from.type) return created;
	let next = created;
	for (const e of extensionsOf(created.type)) {
		const props = e.split?.(next, from);
		if (props) next = { ...next, props: { ...next.props, ...props } };
	}
	return next;
}

export function getSchema(type: string): BlockSchema | undefined {
	return schemas.get(type);
}

export function allSchemas(): BlockSchema[] {
	return [...schemas.values()];
}

/** The addresses of the pictures in a block; what is in the document is one too. */
export const picturesOf = (block: Block): string[] =>
	getSchema(block.type)?.pictures?.of(block).filter(Boolean) ?? [];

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
 * A block that takes no room and is not part of the text's order, such as a
 * sticker over the text: see {@link BlockSchema.floats}.
 */
export const floats = (block: Block | undefined): boolean =>
	Boolean(block && getSchema(block.type)?.floats?.(block));

/** What the blocks ask for the page they are on: see {@link BlockSchema.pageClass}. */
export function pageClassOf(blocks: readonly Block[]): string {
	const known = pageClasses.get(blocks);
	if (known !== undefined) return known;
	const names: string[] = [];
	for (const { type, pageClass } of schemas.values()) {
		if (!pageClass) continue;
		// Not `findLast`: Chrome has it since 97.
		let at = blocks.length - 1;
		while (at >= 0 && blocks[at].type !== type) at--;
		const name = at >= 0 && pageClass(blocks[at]);
		if (name) names.push(name);
	}
	const all = names.join(" ");
	pageClasses.set(blocks, all);
	return all;
}

/**
 * Ordinal of each list item among its siblings (same indent, same type,
 * uninterrupted). Non-list blocks get 0. With `through`, what lies over the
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
