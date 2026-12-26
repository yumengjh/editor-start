/**
 * Keeps marks where they belong while the document changes. They are not in
 * the document, so every change of it is looked at here: once for each letter
 * typed. A mark that cannot be found is kept, and says so; nothing is guessed.
 */
import {
	aroundOf,
	blockQuote,
	cellsPart,
	cellsText,
	gridOf,
	textPart,
} from "./places";
import { hasText, splitsPair, textOf } from "./text";
import type { DocBlock, Mark, MarkPart, Place } from "./types";

type TextPart = Extract<MarkPart, { kind: "text" }>;
type CellsPart = Extract<MarkPart, { kind: "cells" }>;
type Cell = [row: number, col: number];

/** How many blocks before and after are "nearby". */
const NEAR = 3;
/** Words this long, with what is around them, are hardly there by chance. */
const ENOUGH = 12;

/** Whether no part of a mark can be found any more. */
export const isLost = (mark: Mark): boolean =>
	mark.parts.every((part) => part.lost);

/**
 * The marks after a change of the document. What stays the same is the same
 * object, and the same array when that is all of them. Marks have to have been
 * followed up to `before`; for those that were stored, give `[]`.
 */
export function follow(
	marks: Mark[],
	before: DocBlock[],
	after: DocBlock[],
): Mark[] {
	if (before === after || !marks.length) return marks;
	const step = compare(before, after);
	if (!step) return marks;
	let changed = false;
	const next = marks.map((mark) => {
		const parts = mark.parts.map((part) => followPart(part, step));
		if (parts.every((part, i) => part === mark.parts[i])) return mark;
		changed = true;
		return { ...mark, parts };
	});
	return changed ? next : marks;
}

/* ------------------------------------------------------------------ */
/* What changed                                                        */
/* ------------------------------------------------------------------ */

interface Step {
	before: DocBlock[];
	after: DocBlock[];
	/** How many blocks at the start are the same ones. */
	top: number;
	/** Whether any at the start or end are. */
	shared: boolean;
	/** Where the blocks between those are, by id, before and after. */
	old: Map<string, number>;
	now: Map<string, number>;
	/** Which of them are new, or have changed. */
	fresh: number[];
}

/** Blocks never change, they are replaced: comparing them is enough. */
function compare(before: DocBlock[], after: DocBlock[]): Step | null {
	const least = Math.min(before.length, after.length);
	let top = 0;
	while (top < least && before[top] === after[top]) top++;
	if (top === before.length && top === after.length) return null;
	let end = 0;
	while (
		end < least - top &&
		before[before.length - 1 - end] === after[after.length - 1 - end]
	)
		end++;
	const old = new Map<string, number>();
	for (let i = top; i < before.length - end; i++) old.set(before[i].id, i);
	const now = new Map<string, number>();
	const fresh: number[] = [];
	for (let i = top; i < after.length - end; i++) {
		now.set(after[i].id, i);
		const was = old.get(after[i].id);
		if (was === undefined || before[was] !== after[i]) fresh.push(i);
	}
	return { before, after, top, shared: top + end > 0, old, now, fresh };
}

/** `removed` items at `start` became `added` ones. */
interface Change {
	start: number;
	/**
	 * What was only added or only removed may have been so further left, with
	 * the same result: one of two equal letters. This is the furthest.
	 */
	low: number;
	removed: number;
	added: number;
}

/** What differs between two texts, or two lists of rows. */
function changeOf(a: ArrayLike<string>, b: ArrayLike<string>): Change | null {
	const least = Math.min(a.length, b.length);
	let start = 0;
	while (start < least && a[start] === b[start]) start++;
	let same = 0;
	while (
		same < least - start &&
		a[a.length - 1 - same] === b[b.length - 1 - same]
	)
		same++;
	const removed = a.length - start - same;
	const added = b.length - start - same;
	if (!removed && !added) return null;
	let low = start;
	if (!removed || !added) {
		const longer = removed ? a : b;
		const size = removed + added;
		while (low > 0 && longer[low - 1] === longer[low - 1 + size]) low--;
	}
	return { start, low, removed, added };
}

/**
 * Where a range is after a change. What is added at its edges is not in it.
 * Null when the change took one of its ends, or all of it.
 */
function shift(
	from: number,
	to: number,
	{ start, low, removed, added }: Change,
): [number, number] | null {
	const by = added - removed;
	if (start >= to) return [from, to];
	if (low + removed <= from) return [from + by, to + by];
	const inside = Math.min(start, to - removed);
	if (inside >= from && inside >= low && removed < to - from)
		return [from, to + by];
	return null;
}

/* ------------------------------------------------------------------ */
/* One part                                                            */
/* ------------------------------------------------------------------ */

function followPart(part: MarkPart, step: Step): MarkPart {
	const here = step.now.get(part.block);
	const was = step.old.get(part.block);
	// Its block is one of those that are the same: nothing happened to it.
	const outside = here === undefined && was === undefined && step.shared;
	if (part.lost) return recover(part, step, outside);
	if (outside) return part;
	const block = here === undefined ? undefined : step.after[here];
	const old = was === undefined ? undefined : step.before[was];
	if (block && block === old) return part;
	if (part.kind === "text") return followText(part, step, block, old);
	if (part.kind === "cells") return followCells(part, step, block, old);
	if (!block) return lose(part, step);
	const quote = blockQuote(block);
	return quote === part.quote ? part : { ...part, quote };
}

/** Where a lost part is shown when its block is gone: the one before it. */
function anchorOf(id: string, step: Step): { block?: DocBlock; end: boolean } {
	const { before, after, top, old, now } = step;
	const was = old.get(id);
	if (was !== undefined) {
		for (let i = was - 1; i >= top; i--) {
			const at = now.get(before[i].id);
			if (at !== undefined) return { block: after[at], end: true };
		}
		if (top) return { block: after[top - 1], end: true };
	}
	return { block: after[0], end: false };
}

/** The part as it was, marked as lost; `at` is where its words were. */
function lose(part: MarkPart, step: Step, at?: number): MarkPart {
	const home: Place =
		part.kind === "block"
			? { kind: "block", block: part.block }
			: part.kind === "text"
				? { kind: "text", block: part.block, from: part.from, to: part.to }
				: { kind: "cells", block: part.block, from: part.from, to: part.to };
	const lost: MarkPart = { ...part, lost: true, home };
	return shown(lost, step, at);
}

/** A lost part, with a place that exists to show its number at. */
function shown(part: MarkPart, step: Step, at?: number): MarkPart {
	const here = step.now.get(part.block);
	let block = here === undefined ? undefined : step.after[here];
	let end = false;
	const gone = !block;
	if (!block) ({ block, end } = anchorOf(part.block, step));
	const id = block?.id ?? part.block;
	if (part.kind === "text") {
		const text = block ? textOf(block) : "";
		let point = gone
			? end
				? text.length
				: 0
			: Math.min(at ?? part.from, text.length);
		if (splitsPair(text, point)) point--;
		if (id === part.block && point === part.from && point === part.to)
			return part;
		return { ...part, block: id, from: point, to: point };
	}
	if (part.kind === "cells") {
		const grid = (!gone && block && gridOf(block)) || [[""]];
		const row = Math.min(part.from[0], grid.length - 1);
		const col = Math.min(part.from[1], grid[0].length - 1);
		if (
			id === part.block &&
			row === part.from[0] &&
			col === part.from[1] &&
			row === part.to[0] &&
			col === part.to[1]
		)
			return part;
		return { ...part, block: id, from: [row, col], to: [row, col] };
	}
	return id === part.block ? part : { ...part, block: id };
}

/** Whether what a lost part was can be found again after this change. */
function recover(part: MarkPart, step: Step, outside: boolean): MarkPart {
	const { home } = part;
	const at = home && step.now.get(home.block);
	if (home && at !== undefined) {
		const block = step.after[at];
		if (home.kind === "block")
			return { kind: "block", block: block.id, quote: blockQuote(block) };
		if (home.kind === "text" && part.kind === "text" && hasText(block)) {
			const whole = wholeAgain(part, block, home.from);
			if (whole) return whole;
			const found = textPart(block, home.from, home.to);
			// Only a part of it so far, when it is undone step by step.
			if (sameText(found, part))
				return part.was ? { ...found, was: part.was } : found;
		}
		const grid = home.kind === "cells" && gridOf(block);
		if (home.kind === "cells" && grid && has(grid, home.to)) {
			const found = cellsPart(block.id, grid, home.from, home.to);
			if (found.quote === part.quote) return found;
		}
	}
	const found =
		part.kind === "text"
			? anywhere(part, step)
			: part.kind === "cells"
				? (cellsAgain(part, step) ?? movedTable(part, step))
				: undefined;
	return found ?? (outside ? part : shown(part, step));
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const sameText = (a: TextPart, b: TextPart) =>
	a.quote === b.quote &&
	a.around[0] === b.around[0] &&
	a.around[1] === b.around[1];

/** The new part, or the old one when nothing about it is new. */
const renewed = (part: TextPart, next: MarkPart): MarkPart =>
	next.kind === "text" &&
	!part.lost &&
	next.block === part.block &&
	next.from === part.from &&
	next.to === part.to &&
	sameText(next, part)
		? part
		: next;

/** All of what letters were taken away from, when undoing brought them back. */
function wholeAgain(
	{ was }: TextPart,
	block: DocBlock,
	...starts: number[]
): MarkPart | undefined {
	const at = starts.find((from) => was && textOf(block).startsWith(was, from));
	return was && at !== undefined
		? textPart(block, at, at + was.length)
		: undefined;
}

/** Where it went; of something longer that is known until more is written in it. */
function shifted(
	part: TextPart,
	block: DocBlock,
	range: [number, number],
	added: number,
): MarkPart {
	const whole = wholeAgain(part, block, range[0], part.from);
	if (whole) return whole;
	const next = textPart(block, ...range);
	if (next.quote === part.quote && part.was)
		return renewed(part, { ...next, was: part.was });
	if (next.quote.length < part.quote.length && !added)
		return { ...next, was: part.was ?? part.quote };
	return renewed(part, next);
}

function followText(
	part: TextPart,
	step: Step,
	block: DocBlock | undefined,
	old: DocBlock | undefined,
): MarkPart {
	const { from, to, quote } = part;
	let at: number | undefined;
	if (block && hasText(block)) {
		const text = textOf(block);
		const was = old && textOf(old);
		const known = was !== undefined && was.slice(from, to) === quote;
		let region: Region = [0, text.length];
		if (known) {
			const change = changeOf(was, text);
			if (!change) return part;
			const range = shift(from, to, change);
			if (range) return shifted(part, block, range, change.added);
			region = [change.start, change.start + change.added];
			at = change.start;
		} else {
			const same = textPart(block, from, to);
			if (sameText(same, part)) return renewed(part, same);
		}
		// Elsewhere in the block it is another one, that was there before.
		const found = pick(spotsIn(block, part, region).filter((s) => s.fresh));
		if (found) return renewed(part, partAt(found));
	}
	const found = nearby(part, step) ?? anywhere(part, step);
	return found ?? lose(part, step, at);
}

/** Where in a text something is new; null for nowhere. */
type Region = [start: number, end: number] | null;

/** A place with the words of a part. */
interface Spot {
	block: DocBlock;
	from: number;
	to: number;
	/** Whether what was before and after them is so here. */
	left: boolean;
	right: boolean;
	/** Enough is the same to know it without its neighbours. */
	sure: boolean;
	/** It came with this change. What was there before is another one. */
	fresh: boolean;
}

const partAt = ({ block, from, to }: Spot) => textPart(block, from, to);

/** How much a text says: a Chinese character about as much as two letters. */
const weight = (text: string) =>
	text.length + (text.match(/[\u2e80-\u9fff\uac00-\ud7af]/g)?.length ?? 0);

function spotsIn(block: DocBlock, part: TextPart, region: Region): Spot[] {
	const { quote, around } = part;
	const text = textOf(block);
	const spots: Spot[] = [];
	if (!quote) return spots;
	for (
		let from = text.indexOf(quote);
		from >= 0;
		from = text.indexOf(quote, from + 1)
	) {
		const to = from + quote.length;
		const [before, after] = aroundOf(text, from, to);
		// Where the block ended, it has to end here too.
		const left = around[0] ? before.endsWith(around[0]) : !before;
		const right = around[1] ? after.startsWith(around[1]) : !after;
		let [l, r] = [0, 0];
		while (
			l < before.length &&
			l < around[0].length &&
			before[before.length - 1 - l] === around[0][around[0].length - 1 - l]
		)
			l++;
		while (
			r < after.length &&
			r < around[1].length &&
			after[r] === around[1][r]
		)
			r++;
		const known =
			before.slice(before.length - l) +
			quote.slice(0, ENOUGH) +
			after.slice(0, r);
		spots.push({
			block,
			from,
			to,
			left,
			right,
			sure: weight(known) >= ENOUGH,
			fresh: region !== null && from < region[1] && to > region[0],
		});
	}
	return spots;
}

/** What is new in the text of a block. */
function regionOf(block: DocBlock, step: Step): Region {
	if (!step.now.has(block.id)) return null;
	const was = step.old.get(block.id);
	const text = textOf(block);
	if (was === undefined) return [0, text.length];
	const change =
		step.before[was] === block
			? null
			: changeOf(textOf(step.before[was]), text);
	return change && [change.start, change.start + change.added];
}

/** The one that is meant, by what is around it. Of several alike, none. */
function pick(spots: Spot[]): Spot | undefined {
	const both = spots.filter((spot) => spot.left && spot.right);
	const one = spots.filter((spot) => spot.left || spot.right);
	const best = both.length ? both : one.length ? one : spots;
	return best.length === 1 ? best[0] : undefined;
}

/**
 * In the blocks around the one it was in: that was split, or joined to another
 * one. Only what is new there: an equal word next to it is another one.
 */
function nearby(part: TextPart, step: Step): MarkPart | undefined {
	const was = step.old.get(part.block);
	const at =
		step.now.get(part.block) ??
		(was === undefined
			? undefined
			: Math.min(was, step.top + Math.max(0, step.now.size - 1)));
	if (at === undefined) return undefined;
	const spots = step.fresh
		.filter((i) => Math.abs(i - at) <= NEAR)
		.flatMap((i) => {
			const block = step.after[i];
			return spotsIn(block, part, regionOf(block, step));
		});
	const found = pick(spots.filter((spot) => spot.fresh));
	return found && (found.left || found.right || found.sure)
		? partAt(found)
		: undefined;
}

/**
 * In all of the document: cut and pasted, moved, undone. It has to have come
 * with this change, or deleting words would move the mark to equal ones.
 */
function anywhere(part: TextPart, step: Step): MarkPart | undefined {
	const spots = step.fresh.flatMap((i) => {
		const block = step.after[i];
		return spotsIn(block, part, regionOf(block, step));
	});
	// Nearly always: the other blocks need not be read at all.
	if (!spots.some((spot) => spot.fresh)) return undefined;
	const fresh = new Set(step.fresh);
	step.after.forEach((block, i) => {
		if (!fresh.has(i)) spots.push(...spotsIn(block, part, null));
	});
	const found = pick(spots);
	return found?.fresh && ((found.left && found.right) || found.sure)
		? partAt(found)
		: undefined;
}

/* ------------------------------------------------------------------ */
/* Cells                                                               */
/* ------------------------------------------------------------------ */

const has = (grid: string[][], [row, col]: Cell) =>
	row < grid.length && col < grid[0].length;

const rowsOf = (grid: string[][]) => grid.map((row) => row.join("\t"));
const columnsOf = (grid: string[][]) =>
	grid[0].map((_, col) => grid.map((row) => row[col]).join("\n"));

function followCells(
	part: CellsPart,
	step: Step,
	block: DocBlock | undefined,
	old: DocBlock | undefined,
): MarkPart {
	const grid = block && gridOf(block);
	if (!block || !grid) return movedTable(part, step) ?? lose(part, step);
	const was = old && gridOf(old);
	const { from, to, quote } = part;
	const known =
		was && has(was, to) && cellsText(was, from, to) === quote ? was : undefined;
	const at = known
		? movedCells(known, grid, part)
		: has(grid, to) && cellsText(grid, from, to) === quote
			? { from, to }
			: onlyCells(grid, quote);
	if (!at) return lose(part, step);
	const next = cellsPart(block.id, grid, at.from, at.to);
	const same =
		next.quote === quote &&
		String(next.from) === String(from) &&
		String(next.to) === String(to);
	return same ? part : next;
}

type Cells = { from: Cell; to: Cell };

/** Where cells are after a change of their table. */
function movedCells(
	was: string[][],
	grid: string[][],
	{ from, to, quote }: CellsPart,
): Cells | undefined {
	const sameRows = was.length === grid.length;
	const sameColumns = was[0].length === grid[0].length;
	if (sameRows && sameColumns) {
		// A row or column was moved; otherwise it is these cells one writes in.
		const down = movedBy(rowsOf(was), rowsOf(grid), from[0], to[0]);
		const right = down
			? 0
			: movedBy(columnsOf(was), columnsOf(grid), from[1], to[1]);
		return {
			from: [from[0] + down, from[1] + right],
			to: [to[0] + down, to[1] + right],
		};
	}
	if (sameColumns) {
		const rows = kept(from[0], to[0], changeOf(rowsOf(was), rowsOf(grid)));
		if (rows) return { from: [rows[0], from[1]], to: [rows[1], to[1]] };
	} else if (sameRows) {
		const change = changeOf(columnsOf(was), columnsOf(grid));
		const cols = kept(from[1], to[1], change);
		if (cols) return { from: [from[0], cols[0]], to: [to[0], cols[1]] };
	}
	// With equal ones before, what is left may be one of those.
	return cellsWith(was, quote).length === 1
		? onlyCells(grid, quote)
		: undefined;
}

/** How far rows or columns were moved: all that is in them is elsewhere now. */
function movedBy(was: string[], now: string[], first: number, last: number) {
	const size = last + 1 - first;
	const band = (list: string[], at: number) =>
		list.slice(at, at + size).join("\n");
	const own = band(was, first);
	if (!own.trim() || band(now, first) === own) return 0;
	const found: number[] = [];
	for (let at = 0; at + size <= now.length; at++)
		if (band(now, at) === own && band(was, at) !== own) found.push(at);
	return found.length === 1 ? found[0] - first : 0;
}

/** Rows or columns after a change, both ends included; what is left of them. */
function kept(
	first: number,
	last: number,
	change: Change | null,
): [number, number] | undefined {
	if (!change) return [first, last];
	const range = shift(first, last + 1, change);
	if (range) return [range[0], range[1] - 1];
	if (change.added) return undefined;
	const { start, removed } = change;
	const from = Math.min(first, start);
	const to = last + 1 > start + removed ? last + 1 - removed : start;
	return to > from ? [from, to - 1] : undefined;
}

/** Everywhere these cells are; empty ones are not looked for. */
function cellsWith(grid: string[][], quote: string): Cells[] {
	const found: Cells[] = [];
	if (!quote.trim()) return found;
	const lines = quote.split("\n");
	const height = lines.length;
	const width = lines[0].split("\t").length;
	for (let row = 0; row + height <= grid.length; row++)
		for (let col = 0; col + width <= grid[0].length; col++) {
			const to: Cell = [row + height - 1, col + width - 1];
			if (cellsText(grid, [row, col], to) === quote)
				found.push({ from: [row, col], to });
		}
	return found;
}

function onlyCells(grid: string[][], quote: string): Cells | undefined {
	const found = cellsWith(grid, quote);
	return found.length === 1 ? found[0] : undefined;
}

/** Lost cells that came back to their table at another place. */
function cellsAgain(part: CellsPart, step: Step): MarkPart | undefined {
	const id = part.home?.block ?? part.block;
	const [here, was] = [step.now.get(id), step.old.get(id)];
	if (here === undefined || weight(part.quote) < ENOUGH) return undefined;
	const block = step.after[here];
	const grid = gridOf(block);
	const old = was === undefined ? undefined : gridOf(step.before[was]);
	const at = grid && onlyCells(grid, part.quote);
	if (!at || (old && cellsWith(old, part.quote).length)) return undefined;
	return cellsPart(block.id, grid, at.from, at.to);
}

/** The same cells of a table that is new here: cut and pasted as a whole. */
function movedTable(part: CellsPart, step: Step): MarkPart | undefined {
	if (!part.quote.trim()) return undefined;
	const { from, to } = part.home?.kind === "cells" ? part.home : part;
	const found: MarkPart[] = [];
	for (const i of step.fresh) {
		const block = step.after[i];
		if (step.old.has(block.id)) continue;
		const grid = gridOf(block);
		if (!grid || !has(grid, to)) continue;
		const next = cellsPart(block.id, grid, from, to);
		if (next.quote === part.quote) found.push(next);
	}
	return found.length === 1 ? found[0] : undefined;
}
