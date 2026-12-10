import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import { textOf } from "../model/inline";
import type { Block } from "../model/types";
import type { RenderOutlineItem } from "./options";

/**
 * Blocks of a Markdown document with positional ids (`m0`, `m1`, …): parsing
 * gives random ids, and the server and the browser must agree on them for
 * the browser to take over server-rendered sections.
 */
export function blocksOfMarkdown(markdown: string): Block[] {
	const blocks = parseMarkdown(markdown);
	for (let i = 0; i < blocks.length; i++) blocks[i].id = `m${i}`;
	return blocks;
}

/** Headings in document order. */
export function outlineOf(blocks: readonly Block[]): RenderOutlineItem[] {
	const out: RenderOutlineItem[] = [];
	for (const block of blocks) {
		if (block.type !== "heading") continue;
		out.push({
			id: block.id,
			level: Number(block.props.level) || 1,
			text: textOf(block.content ?? []),
		});
	}
	return out;
}

export function hasCodeBlock(blocks: readonly Block[]): boolean {
	for (const block of blocks) if (block.type === "code") return true;
	return false;
}
