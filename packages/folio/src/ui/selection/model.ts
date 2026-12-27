/**
 * Pure functions over a cross-block text range. Blocks with text keep the
 * characters outside the range; blocks without text (images, tables, code
 * blocks, dividers…) that the range touches count as selected whole.
 */

import { clone } from "../../model/clone";
import {
	concatRuns,
	lengthOf,
	linkAt,
	marksAt,
	rangeHasMark,
	runsEqual,
	setMark,
	setStyleMark,
	sliceRuns,
} from "../../model/inline";
import { createBlock, hasContent } from "../../model/schema";
import {
	type Block,
	type MarkKey,
	type Marks,
	type Run,
	STYLE_MARKS,
	type StyleMark,
	type ToggleMark,
} from "../../model/types";
import type { OrderedTextRange, TextPoint } from "../../store/selection";

const TOGGLE_KEYS = ["bold", "italic", "underline", "strike", "code"] as const;

/** Whether a block takes part in a text range by its characters. */
export function isTextBlock(block: Block | undefined): boolean {
	return Boolean(block && hasContent(block));
}

/** Text offsets [from, to) of block `index` that the range covers. */
export function coveredPart(
	block: Block,
	index: number,
	range: OrderedTextRange,
): [number, number] {
	const length = lengthOf(block.content);
	const from = index === range.startIndex ? range.start.offset : 0;
	const to = index === range.endIndex ? range.end.offset : length;
	return [Math.min(from, length), Math.min(Math.max(to, from), length)];
}

/**
 * Where the caret goes when the range collapses to its start, and which
 * block holds keyboard focus meanwhile: the start block when it has text,
 * otherwise the end block (its start), otherwise none.
 */
export function holderOf(
	blocks: readonly Block[],
	range: OrderedTextRange,
): TextPoint | null {
	if (isTextBlock(blocks[range.startIndex])) return range.start;
	if (isTextBlock(blocks[range.endIndex])) return range.end;
	return null;
}

/** A splice of the block array, and the caret after it. */
export interface RangeEdit {
	index: number;
	count: number;
	blocks: Block[];
	caret: TextPoint;
	/** Content of the caret block after the edit (`[]` for a new block). */
	runs: Run[];
}

/**
 * Delete the range: the start block keeps its id and gets the end block's
 * remainder appended; the blocks in between and the end block go. With a
 * start block without text, the end block keeps its remainder (and id);
 * with neither, an empty paragraph takes their place.
 */
export function deleteTextRange(
	blocks: readonly Block[],
	range: OrderedTextRange,
): RangeEdit {
	const { startIndex: si, endIndex: ei } = range;
	const first = blocks[si];
	const last = blocks[ei];
	const count = ei - si + 1;
	if (isTextBlock(first)) {
		const head = sliceRuns(first.content ?? [], 0, range.start.offset);
		const tail =
			isTextBlock(last) && ei > si
				? sliceRuns(last.content ?? [], range.end.offset)
				: ei === si
					? sliceRuns(first.content ?? [], range.end.offset)
					: [];
		const runs = concatRuns(head, tail);
		return {
			index: si,
			count,
			blocks: [{ ...first, content: runs }],
			caret: { blockId: first.id, offset: range.start.offset },
			runs,
		};
	}
	if (isTextBlock(last)) {
		const runs = sliceRuns(last.content ?? [], range.end.offset);
		return {
			index: si,
			count,
			blocks: [{ ...last, content: runs }],
			caret: { blockId: last.id, offset: 0 },
			runs,
		};
	}
	const fresh = createBlock("paragraph");
	return {
		index: si,
		count,
		blocks: [fresh],
		caret: { blockId: fresh.id, offset: 0 },
		runs: [],
	};
}

/**
 * The selected content as blocks (for the clipboard): the first and last
 * blocks cut to the selected characters, the blocks in between whole.
 */
export function sliceTextRange(
	blocks: readonly Block[],
	range: OrderedTextRange,
): Block[] {
	const out: Block[] = [];
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!isTextBlock(block)) {
			out.push(clone(block));
			continue;
		}
		const [from, to] = coveredPart(block, i, range);
		const whole = from === 0 && to === lengthOf(block.content);
		out.push(
			clone(
				whole
					? block
					: { ...block, content: sliceRuns(block.content ?? [], from, to) },
			),
		);
	}
	return out;
}

/** Plain text of the range: blocks joined by blank lines. */
export function rangeText(
	blocks: readonly Block[],
	range: OrderedTextRange,
): string {
	const parts: string[] = [];
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!isTextBlock(block)) continue;
		const [from, to] = coveredPart(block, i, range);
		parts.push(
			sliceRuns(block.content ?? [], from, to)
				.map((r) => r.text)
				.join(""),
		);
	}
	return parts.join("\n\n");
}

/**
 * Rewrite the covered part of every text block in the range with `fn`.
 * Returns the new blocks of the range (same objects where nothing changed)
 * or null when nothing changed.
 */
export function mapRangeRuns(
	blocks: readonly Block[],
	range: OrderedTextRange,
	fn: (runs: Run[], from: number, to: number) => Run[],
): Block[] | null {
	const out: Block[] = [];
	let changed = false;
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!isTextBlock(block)) {
			out.push(block);
			continue;
		}
		const [from, to] = coveredPart(block, i, range);
		const runs = block.content ?? [];
		const next = to > from ? fn(runs, from, to) : runs;
		if (next === runs || runsEqual(next, runs)) out.push(block);
		else {
			changed = true;
			out.push({ ...block, content: next });
		}
	}
	return changed ? out : null;
}

/** Text blocks with at least one covered character. */
function coveredParts(blocks: readonly Block[], range: OrderedTextRange) {
	const parts: Array<{ runs: Run[]; from: number; to: number }> = [];
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!isTextBlock(block)) continue;
		const [from, to] = coveredPart(block, i, range);
		if (to > from) parts.push({ runs: block.content ?? [], from, to });
	}
	return parts;
}

/** Whether every selected character carries `key`. */
export function rangeHas(
	blocks: readonly Block[],
	range: OrderedTextRange,
	key: MarkKey,
): boolean {
	const parts = coveredParts(blocks, range);
	return (
		parts.length > 0 &&
		parts.every(({ runs, from, to }) => rangeHasMark(runs, from, to, key))
	);
}

/** Toggle a mark over the range: removed when every character has it, added otherwise. */
export function toggleRangeMark(
	blocks: readonly Block[],
	range: OrderedTextRange,
	key: ToggleMark,
) {
	const value = rangeHas(blocks, range, key) ? undefined : true;
	return mapRangeRuns(blocks, range, (runs, from, to) =>
		setMark(runs, from, to, key, value),
	);
}

/** Set (or with `undefined`, remove) one mark over the range. */
export function setRangeMark(
	blocks: readonly Block[],
	range: OrderedTextRange,
	key: MarkKey,
	value: Marks[MarkKey] | undefined,
) {
	return mapRangeRuns(blocks, range, (runs, from, to) =>
		setStyleMark(runs, from, to, key, value),
	);
}

/**
 * Set the inline marks of the range exactly (format painter), or with
 * `null` clear every mark including links.
 */
export function applyRangeMarks(
	blocks: readonly Block[],
	range: OrderedTextRange,
	marks: Marks | null,
) {
	return mapRangeRuns(blocks, range, (runs, from, to) => {
		let next = runs;
		if (!marks) {
			for (const key of [...TOGGLE_KEYS, ...STYLE_MARKS, "link"] as const)
				next = setMark(next, from, to, key, undefined);
		} else {
			// Code last: applying it strips the other marks.
			for (const key of [...STYLE_MARKS, ...TOGGLE_KEYS])
				next = setMark(next, from, to, key, marks[key] || undefined);
		}
		return next;
	});
}

/** The first block with a covered character. */
export function firstCovered(
	blocks: readonly Block[],
	range: OrderedTextRange,
): Block | null {
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		if (!isTextBlock(blocks[i])) continue;
		const [from, to] = coveredPart(blocks[i], i, range);
		if (to > from) return blocks[i];
	}
	return null;
}

/**
 * Toolbar state of the range: marks every character has, style and link at
 * the start. Stops once nothing can change any more: the range may be all of
 * a huge document.
 */
export function rangeState(blocks: readonly Block[], range: OrderedTextRange) {
	let first: { runs: Run[]; from: number; to: number } | null = null;
	let several = false;
	let shared: readonly ToggleMark[] = TOGGLE_KEYS;
	for (let i = range.startIndex; i <= range.endIndex; i++) {
		const block = blocks[i];
		if (!isTextBlock(block)) continue;
		const [from, to] = coveredPart(block, i, range);
		if (to <= from) continue;
		const runs = block.content ?? [];
		if (first) several = true;
		else first = { runs, from, to };
		shared = shared.filter((key) => rangeHasMark(runs, from, to, key));
		if (several && !shared.length) break;
	}
	const marks: Partial<Record<MarkKey, boolean>> = {};
	for (const key of TOGGLE_KEYS)
		marks[key] = Boolean(first) && shared.includes(key);
	const at = first
		? (sliceRuns(first.runs, first.from, first.to)[0]?.marks ??
			marksAt(first.runs, first.from) ??
			{})
		: {};
	const style: Partial<Record<StyleMark, string>> = {};
	for (const key of STYLE_MARKS) {
		const value = at[key];
		if (value) style[key] = value;
	}
	const link =
		first && !several ? linkAt(first.runs, first.from, first.to) : undefined;
	return { marks, style, link, collapsed: false };
}
