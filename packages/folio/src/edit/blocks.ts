/** Blocks of any document, however broken, in the shape the core relies on. */
import { type Block, getSchema } from "../core";
import { MarkdownCache } from "../markdown";
import { imageAlign, imageWidth } from "../model/media";

/** Deeper than anyone nests a list; the core counts up to the number given. */
const MAX_LEVEL = 100;

/** A list item with a level and a start that the core can count with. */
function tidy(block: Block): Block {
	if (!getSchema(block.type)?.list) return block;
	const { indent, start, ...rest } = block.props;
	const props: Block["props"] = rest;
	const level = typeof indent === "number" ? Math.trunc(indent) : 0;
	props.indent = Math.min(MAX_LEVEL, Math.max(0, level));
	if (start !== null && typeof start !== "object") props.start = start;
	return { ...block, props };
}

/** A table that says nothing about its columns, which the core counts on. */
function aligned(block: Block): Block {
	const rows = block.props.rows as unknown[][] | undefined;
	const { align } = block.props;
	if (
		block.type !== "table" ||
		Array.isArray(align) ||
		!Array.isArray(rows?.[0])
	)
		return block;
	return {
		...block,
		props: { ...block.props, align: rows[0].map(() => null) },
	};
}

/** Out of time, memory or stack: that is not about one block. */
export const isLimit = (error: unknown): boolean =>
	!(error instanceof Error) ||
	error instanceof RangeError ||
	error.name === "InternalError";

/**
 * A block whose props are not what its type needs, as one of a type the
 * editor does not know: it is written as JSON, under its own name. The name
 * is an object, and so none that is registered.
 */
const foreign = (block: Block): Block => ({
	...block,
	type: Object(block.type),
});

/** One broken block must not hide the others. */
export function forgiving<T>(input: Block[], write: (blocks: Block[]) => T): T {
	const blocks = input.map((block) => aligned(tidy(block)));
	try {
		return write(blocks);
	} catch (error) {
		if (isLimit(error)) throw error;
	}
	return write(
		blocks.map((block) => {
			try {
				write([block]);
				return block;
			} catch (error) {
				if (isLimit(error)) throw error;
				return foreign(block);
			}
		}),
	);
}

export const FILE = "yueditor:file/";

/** Types that are a file, and nothing else. */
export const FILES = new Set(["image", "attachment", "sticker"]);

/**
 * All files look the same: a name, and where to ask for them. How large a
 * picture is and where it stands is said as well, and so of a sticker.
 */
export function asPicture(block: Block): Block {
	if (!FILES.has(block.type) || block.type === "sticker") return block;
	const { src, alt, name, caption, width, align } = block.props;
	if (typeof src !== "string" || !src.startsWith(FILE)) return block;
	const text = [alt, name].find((each) => typeof each === "string") ?? "";
	const props: Block["props"] = { src, alt: text };
	if (typeof caption === "string") props.caption = caption;
	if (block.type === "image") {
		if (imageWidth(width) !== undefined) props.width = width;
		if (imageAlign(align)) props.align = align;
	}
	return { ...block, type: "image", props };
}

/**
 * `partsOf` for a document that is changed bit by bit: only blocks that were not
 * there before are written, which matters where there are a hundred thousand.
 */
export class Parts {
	private readonly ready = new WeakMap<Block, Block>();
	private readonly markdown = new MarkdownCache();
	private last?: { blocks: Block[]; parts: string[] };

	of(blocks: Block[]): string[] {
		if (this.last?.blocks === blocks) return this.last.parts;
		const { parts: texts } = this.layout(blocks);
		// A text, then what is between it and the next one.
		const parts = blocks.map(
			(_, i) => texts[i * 2] + (texts[i * 2 + 1] ?? "\n"),
		);
		if (parts.length === 1 && parts[0] === "\n") parts[0] = "";
		this.last = { blocks, parts };
		return parts;
	}

	private layout(blocks: Block[]) {
		const ready = blocks.map((block) => {
			let made = this.ready.get(block);
			if (!made) {
				made = aligned(tidy(asPicture(block)));
				this.ready.set(block, made);
			}
			return made;
		});
		try {
			return this.markdown.layout(ready);
		} catch (error) {
			if (isLimit(error)) throw error;
		}
		// One broken block must not hide the others.
		return this.markdown.layout(
			ready.map((block, i) => {
				try {
					this.markdown.layout([block]);
					return block;
				} catch (error) {
					if (isLimit(error)) throw error;
					const other = foreign(block);
					this.ready.set(blocks[i], other);
					return other;
				}
			}),
		);
	}
}

/**
 * The document in Markdown, cut before each block: lists are numbered and
 * nested as a whole. Joined, the parts are the document.
 */
export const partsOf = (blocks: Block[]): string[] => new Parts().of(blocks);
