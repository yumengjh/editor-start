/**
 * The exported HTML in sections, so a long document's preview can render
 * only the part near the viewport and rebuild only what changed.
 *
 * `serializeHtml` keeps one piece of state across blocks: the stack of open
 * lists. A non-list block closes every open list, and list numbering
 * (`listOrdinals`) restarts after one too. So between two blocks where the
 * stack is empty, the HTML before and after are independent, and the HTML of
 * the blocks after the cut is `serializeHtml` of those blocks alone.
 *
 * Sections are cut only there, and never before a nested block
 * (`props.indent > 0`), which belongs with the item above it. Joining the
 * sections' HTML with "\n" (skipping sections that produce none) gives
 * `serializeHtml(blocks)` exactly.
 *
 * Where a section starts is decided by the blocks themselves (a hash of the
 * block id picks cut points), not by counting from the top, so inserting or
 * removing a block moves only the boundaries next to it; every other section
 * keeps its blocks and its cached HTML.
 */
import { getSchema, indentOf, isListBlock } from "../model/schema";
import { floats } from "../model/sticker";
import type { Block } from "../model/types";
import { type AsView, listKind, serializeHtml } from "./index";

export interface SectionOptions {
	/** A section has at least this many blocks where the document allows. Default 6. */
	min?: number;
	/** Past this many blocks, cut at the next allowed point. Default 48. */
	max?: number;
	/** One allowed cut point in about `spread` becomes a boundary. Default 12. */
	spread?: number;
	/** As a page shows them; without it, as they are exported. */
	view?: AsView;
}

const DEFAULTS = { min: 6, max: 48, spread: 12 } as const;

/**
 * Whether a section may start at `blocks[index]`: the HTML before it is
 * complete (no list is open) and the block is not nested under the one above.
 */
export function canSplitBefore(
	blocks: readonly Block[],
	index: number,
): boolean {
	if (index <= 0 || index >= blocks.length) return false;
	if (indentOf(blocks[index]) > 0) return false;
	// A list counts on across the stickers over it.
	let before = index - 1;
	let after = index;
	while (floats(blocks[before])) before--;
	while (floats(blocks[after])) after++;
	return !(isListBlock(blocks[before]) && isListBlock(blocks[after]));
}

/**
 * A cut where the seam looks the same as in the full rendering: before a
 * heading (whose top margin is the larger one) or between two blocks of the
 * same kind (equal margins).
 */
function cleanCut(blocks: readonly Block[], index: number): boolean {
	const block = blocks[index];
	return block.type === "heading" || block.type === blocks[index - 1].type;
}

/** FNV-1a of a string: a cheap, stable spread of block ids. */
function hash(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** Index of the first block of each section; always starts with 0 (empty for no blocks). */
export function sectionStarts(
	blocks: readonly Block[],
	options: SectionOptions = {},
): number[] {
	const min = Math.max(1, options.min ?? DEFAULTS.min);
	const max = Math.max(min, options.max ?? DEFAULTS.max);
	const spread = Math.max(1, Math.floor(options.spread ?? DEFAULTS.spread));
	if (!blocks.length) return [];
	const starts = [0];
	let last = 0;
	for (let index = 1; index < blocks.length; index++) {
		const length = index - last;
		if (length < min || !canSplitBefore(blocks, index)) continue;
		const clean = cleanCut(blocks, index);
		const picked = clean && hash(blocks[index].id) % spread === 0;
		// Long runs without a picked point still end: at a clean cut if one
		// comes soon, otherwise at any allowed one.
		if (picked || (length >= max && (clean || length >= 2 * max))) {
			starts.push(index);
			last = index;
		}
	}
	return starts;
}

/** A run of blocks and its HTML, generated on first use and kept while the blocks are unchanged. */
export class HtmlSection {
	/** Stable across rebuilds while the first block is the same: the id of the first block. */
	readonly key: string;
	private text: string | null = null;

	constructor(
		readonly blocks: readonly Block[],
		private readonly owner: HtmlSections,
	) {
		this.key = blocks[0]?.id ?? "";
	}

	/** Whether this section's HTML has been generated. */
	get generated(): boolean {
		return this.text !== null;
	}

	html(): string {
		if (this.text === null) {
			this.owner.generations++;
			this.text = serializeHtml(
				this.blocks as Block[],
				this.owner.options.view,
			);
		}
		return this.text;
	}
}

export interface SectionLayout {
	sections: HtmlSection[];
	/** `starts[i]` is the index of the first block of `sections[i]`. */
	starts: number[];
}

function sameRun(
	cached: readonly Block[],
	blocks: readonly Block[],
	from: number,
	to: number,
): boolean {
	if (cached.length !== to - from) return false;
	for (let i = 0; i < cached.length; i++) {
		if (cached[i] !== blocks[from + i]) return false;
	}
	return true;
}

/**
 * Splits documents into sections and keeps each section, with its HTML, for
 * as long as its block objects stay the same (blocks are immutable: an edit
 * replaces the object).
 */
export class HtmlSections {
	/** How many times a section's HTML was generated (for tests and debugging). */
	generations = 0;
	private cache = new WeakMap<Block, HtmlSection>();

	constructor(readonly options: SectionOptions = {}) {}

	build(blocks: readonly Block[]): SectionLayout {
		const starts = sectionStarts(blocks, this.options);
		const sections: HtmlSection[] = new Array(starts.length);
		for (let i = 0; i < starts.length; i++) {
			const from = starts[i];
			const to = starts[i + 1] ?? blocks.length;
			const first = blocks[from];
			let section = this.cache.get(first);
			if (!section || !sameRun(section.blocks, blocks, from, to)) {
				section = new HtmlSection(blocks.slice(from, to), this);
				this.cache.set(first, section);
			}
			sections[i] = section;
		}
		return { sections, starts };
	}
}

/** The document's HTML from its sections: equal to `serializeHtml` of all their blocks. */
export function joinSections(sections: readonly HtmlSection[]): string {
	const parts: string[] = [];
	for (const section of sections) {
		const html = section.html();
		if (html) parts.push(html);
	}
	return parts.join("\n");
}

/** Index of the section holding block `index`, from `starts` (-1 when out of range). */
export function sectionOfBlock(
	starts: readonly number[],
	index: number,
): number {
	if (index < 0 || !starts.length) return -1;
	let low = 0;
	let high = starts.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (starts[mid] <= index) low = mid;
		else high = mid - 1;
	}
	return low;
}

/**
 * Which top-level element of a section's HTML renders the section's block
 * `local`: the element itself for a plain block, the outermost list for a
 * list item. -1 for a block that renders nothing (an unknown type).
 */
export function topLevelElementOf(
	blocks: readonly Block[],
	local: number,
): number {
	let element = -1;
	const stack: Array<{ kind: string; indent: number }> = [];
	for (let i = 0; i <= local && i < blocks.length; i++) {
		const block = blocks[i];
		const schema = getSchema(block.type);
		if (schema?.list) {
			const indent = indentOf(block);
			const kind = listKind(block.type);
			while (stack.length) {
				const top = stack[stack.length - 1];
				if (top.indent < indent || (top.indent === indent && top.kind === kind))
					break;
				stack.pop();
			}
			const top = stack[stack.length - 1];
			if (!top || top.indent !== indent) {
				if (!stack.length) element++;
				stack.push({ kind, indent });
			}
			continue;
		}
		stack.length = 0;
		if (!schema) {
			if (i === local) return -1;
			continue;
		}
		element++;
	}
	return element;
}
