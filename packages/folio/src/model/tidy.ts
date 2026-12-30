/** Documents may come from anywhere, and hold what no editor wrote. */
import { getSchema } from "./schema";
import type { Block } from "./types";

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

/** A block in the shape the rest relies on. */
export const tidied = (block: Block): Block => aligned(tidy(block));

/** Out of time, memory or stack: that is not about one block. */
export const isLimit = (error: unknown): boolean =>
	!(error instanceof Error) ||
	error instanceof RangeError ||
	error.name === "InternalError";
