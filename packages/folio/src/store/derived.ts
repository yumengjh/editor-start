/**
 * Data derived from the document for the status bar and the outline. Both
 * are cached per block object, so after an edit only the changed blocks are
 * measured again.
 */
import { countWords, plainTextOf } from "../markdown";
import { textOf } from "../model/inline";
import { type BlockSchema, getSchema } from "../model/schema";
import type { Block } from "../model/types";

/** Document statistics shown in the status bar. */
export interface DocStats {
	/** Words; each CJK character counts as one. */
	words: number;
	/** Characters other than whitespace. */
	chars: number;
	/** Reading time in minutes at 300 words per minute; at least 1. */
	minutes: number;
}

/** One heading of the document outline. */
export interface OutlineItem {
	id: string;
	level: number;
	/** The heading's plain text (may be empty). */
	text: string;
}

interface Counts {
	schema: BlockSchema | undefined;
	words: number;
	chars: number;
}

/** A block's plain text exactly as `Array#join` would render it. */
function plainText(block: Block): string {
	const text: unknown = plainTextOf(block);
	return text == null ? "" : String(text);
}

/**
 * Word and character counts of a document. Remembers the last blocks array
 * it measured and, for the next one, only re-counts the blocks between the
 * common prefix and the common suffix of the two arrays.
 *
 * Counting each block separately gives the same totals as counting the
 * blocks' plain text joined with newlines: words never span a newline and
 * whitespace is not counted as a character.
 */
export class StatsCounter {
	/** The counts added to the totals, per block object. */
	private counts = new WeakMap<Block, Counts>();
	private last: { blocks: readonly Block[]; stats: DocStats } | null = null;

	private add(block: Block): Counts {
		const schema = getSchema(block.type);
		let counts = this.counts.get(block);
		if (!counts || counts.schema !== schema) {
			const text = plainText(block);
			counts = {
				schema,
				words: countWords(text),
				chars: text.replace(/\s/g, "").length,
			};
			this.counts.set(block, counts);
		}
		return counts;
	}

	/** Counts removed from the totals: exactly what was added for this block. */
	private removed(block: Block): Counts {
		return this.counts.get(block) ?? this.add(block);
	}

	get(blocks: readonly Block[]): DocStats {
		const last = this.last;
		if (last?.blocks === blocks) return last.stats;
		let words = 0;
		let chars = 0;
		if (last) {
			const prev = last.blocks;
			let start = 0;
			const shortest = Math.min(prev.length, blocks.length);
			while (start < shortest && prev[start] === blocks[start]) start++;
			let endPrev = prev.length;
			let endNext = blocks.length;
			while (
				endPrev > start &&
				endNext > start &&
				prev[endPrev - 1] === blocks[endNext - 1]
			) {
				endPrev--;
				endNext--;
			}
			words = last.stats.words;
			chars = last.stats.chars;
			for (let i = start; i < endPrev; i++) {
				const counts = this.removed(prev[i]);
				words -= counts.words;
				chars -= counts.chars;
			}
			for (let i = start; i < endNext; i++) {
				const counts = this.add(blocks[i]);
				words += counts.words;
				chars += counts.chars;
			}
		} else {
			for (const block of blocks) {
				const counts = this.add(block);
				words += counts.words;
				chars += counts.chars;
			}
		}
		const stats =
			last && last.stats.words === words && last.stats.chars === chars
				? last.stats
				: { words, chars, minutes: Math.max(1, Math.round(words / 300)) };
		this.last = { blocks, stats };
		return stats;
	}
}

/**
 * The document's headings. Entries are cached per block object and the
 * previous array is returned while no heading changed, so views showing the
 * outline do not re-render for edits elsewhere.
 */
export class OutlineBuilder {
	private items = new WeakMap<Block, OutlineItem>();
	private last: { blocks: readonly Block[]; outline: OutlineItem[] } | null =
		null;

	get(blocks: readonly Block[]): OutlineItem[] {
		const last = this.last;
		if (last?.blocks === blocks) return last.outline;
		const outline: OutlineItem[] = [];
		for (const block of blocks) {
			if (block.type !== "heading") continue;
			let item = this.items.get(block);
			if (!item) {
				item = {
					id: block.id,
					level: Number(block.props.level) || 1,
					text: textOf(block.content),
				};
				this.items.set(block, item);
			}
			outline.push(item);
		}
		const prev = last?.outline;
		const same =
			prev?.length === outline.length &&
			outline.every((item, i) => item === prev[i]);
		const result = same && prev ? prev : outline;
		this.last = { blocks, outline: result };
		return result;
	}
}
