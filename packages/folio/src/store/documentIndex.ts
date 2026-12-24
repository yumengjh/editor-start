import {
	type BlockMetrics,
	BlockTree,
	type ListDelta,
} from "../core/blockTree";
import {
	type BlockSpan,
	countWords,
	type LineRange,
	plainTextOf,
} from "../markdown";
import { textOf } from "../model/inline";
import type { Block } from "../model/types";
import type { DocStats, OutlineItem } from "./derived";

const defaultHeight = () => 48;

/** Order and aggregate measurements for the store's current block snapshots. */
export class DocumentIndex {
	tree: BlockTree;
	private estimate: (block: Block) => number = defaultHeight;
	private readonly counts = new WeakMap<
		Block,
		{ words: number; chars: number }
	>();
	private readonly items = new WeakMap<Block, OutlineItem>();
	private ranges: LineRange[] | null = null;
	private chars = 0;
	private stats: DocStats | null = null;
	private outline: OutlineItem[] = [];
	private outlineDirty = true;
	private title: { index: number; heading: boolean; text: string } | null =
		null;

	constructor(blocks: Block[]) {
		this.tree = this.build(blocks);
	}

	setHeightEstimator(estimate: (block: Block) => number): () => void {
		this.estimate = estimate;
		return () => {
			if (this.estimate === estimate) this.estimate = defaultHeight;
		};
	}

	/** What the blocks from `start` up to `end` say together. */
	countRange(blocks: Block[], start: number, end: number) {
		let words = 0;
		let chars = 0;
		for (let i = start; i < end; i++) {
			const count = this.count(blocks[i]);
			words += count.words;
			chars += count.chars;
		}
		return { words, chars };
	}

	private count(block: Block) {
		let result = this.counts.get(block);
		if (!result) {
			const text = String(plainTextOf(block) ?? "");
			result = {
				words: countWords(text),
				chars: text.replace(/\s/g, "").length,
			};
			this.counts.set(block, result);
		}
		return result;
	}

	private metrics(block: Block, previous?: Block): Partial<BlockMetrics> {
		return {
			words: this.count(block).words,
			heading: block.type === "heading",
			...(block.type !== previous?.type && {
				height: this.estimate(block),
				measured: false,
			}),
		};
	}

	private build(blocks: Block[], before?: Block[]): BlockTree {
		let chars = 0;
		const tree = BlockTree.from(
			blocks.map((block) => block.id),
			(id, index) => {
				const block = blocks[index];
				chars += this.count(block).chars;
				const oldIndex = before ? this.tree.indexOf(id) : -1;
				return before && oldIndex >= 0 && before[oldIndex] === block
					? this.tree.metricsOf(id)
					: this.metrics(block);
			},
		);
		this.chars = chars;
		this.outlineDirty = true;
		return tree;
	}

	private updateTitle(blocks: Block[], { start, oldEnd, newEnd }: BlockSpan) {
		const title = this.title;
		if (!title) return;
		if (start <= title.index && title.index < oldEnd) {
			this.title = null;
			return;
		}
		if (title.index >= oldEnd) title.index += newEnd - oldEnd;
		const end = title.heading ? Math.min(newEnd, title.index) : newEnd;
		for (let i = start; i < end; i++) {
			const block = blocks[i];
			const heading = block.type === "heading";
			const canTakePrecedence = heading || (!title.heading && i < title.index);
			if (canTakePrecedence && textOf(block.content).trim()) {
				this.title = null;
				return;
			}
		}
	}

	update(before: Block[], after: Block[], span: BlockSpan): void {
		const { start, oldEnd, newEnd } = span;
		if (start === oldEnd && start === newEnd) return;
		this.ranges = null;
		this.updateTitle(after, span);
		if (
			start === 0 &&
			oldEnd === before.length &&
			newEnd === after.length &&
			newEnd > 1024
		) {
			this.tree = this.build(after, before);
			return;
		}
		let sameOrder = oldEnd === newEnd;
		for (let i = start; sameOrder && i < oldEnd; i++) {
			sameOrder = before[i].id === after[i].id;
		}
		if (sameOrder) {
			for (let i = start; i < newEnd; i++) {
				const old = before[i];
				const block = after[i];
				if (old === block) continue;
				this.chars += this.count(block).chars - this.count(old).chars;
				this.outlineDirty ||=
					old.type === "heading" || block.type === "heading";
				this.tree.setMetrics(block.id, this.metrics(block, old));
			}
			return;
		}

		const oldBlocks = new Map<string, Block>();
		let chars = this.chars;
		let headings = false;
		for (let i = start; i < oldEnd; i++) {
			const block = before[i];
			oldBlocks.set(block.id, block);
			chars -= this.count(block).chars;
			headings ||= block.type === "heading";
		}
		const insert = new Array<string>(newEnd - start);
		for (let i = start; i < newEnd; i++) insert[i - start] = after[i].id;
		const delta: ListDelta = [
			{ retain: start },
			{ delete: oldEnd - start },
			{ insert },
		];
		this.tree.applyDelta(delta);
		for (let i = start; i < newEnd; i++) {
			const block = after[i];
			chars += this.count(block).chars;
			headings ||= block.type === "heading";
			const previous = oldBlocks.get(block.id);
			if (previous !== block)
				this.tree.setMetrics(block.id, this.metrics(block, previous));
		}
		this.chars = chars;
		this.outlineDirty ||= headings;
	}

	/** Add projected source line ends to the tree once per projection. */
	syncLines(ranges: LineRange[]): void {
		if (this.ranges === ranges) return;
		let previousEnd = 0;
		for (const range of ranges) {
			const end = Math.max(previousEnd, range.to + 1);
			const lines = end - previousEnd;
			if (this.tree.metricsOf(range.id).lines !== lines)
				this.tree.setMetrics(range.id, { lines });
			previousEnd = end;
		}
		this.ranges = ranges;
	}

	getStats(): DocStats {
		const { words } = this.tree.totals();
		if (this.stats?.words !== words || this.stats.chars !== this.chars) {
			this.stats = {
				words,
				chars: this.chars,
				minutes: Math.max(1, Math.round(words / 300)),
			};
		}
		return this.stats;
	}

	getTitle(blocks: Block[]): string {
		if (this.title) return this.title.text;
		let index = blocks.length;
		let heading = false;
		let text = "";
		const headings = this.tree.totals().headings;
		for (let i = 0; i < headings; i++) {
			const at = this.tree.headingAt(i);
			text = textOf(blocks[at].content).trim();
			if (text) {
				index = at;
				heading = true;
				break;
			}
		}
		if (!heading) {
			for (let i = 0; i < blocks.length; i++) {
				text = textOf(blocks[i].content).trim();
				if (text) {
					index = i;
					break;
				}
			}
		}
		const firstLine = text.split("\n", 1)[0].slice(0, 80);
		this.title = { index, heading, text: firstLine };
		return firstLine;
	}

	getOutline(blocks: Block[]): OutlineItem[] {
		if (!this.outlineDirty) return this.outline;
		this.outlineDirty = false;
		const count = this.tree.totals().headings;
		const outline = new Array<OutlineItem>(count);
		let changed = count !== this.outline.length;
		for (let i = 0; i < count; i++) {
			const block = blocks[this.tree.headingAt(i)];
			let item = this.items.get(block);
			if (!item) {
				item = {
					id: block.id,
					level: Number(block.props.level) || 1,
					text: textOf(block.content),
				};
				this.items.set(block, item);
			}
			outline[i] = item;
			changed ||= item !== this.outline[i];
		}
		if (changed) this.outline = outline;
		return this.outline;
	}
}
