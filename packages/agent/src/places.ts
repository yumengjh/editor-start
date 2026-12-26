/** Places in a document: what is there, and the steps from words to all of it. */
import { hasText, lineAt, sentenceAt, splitsPair, textOf } from "./text";
import type { DocBlock, Level, LevelName, MarkPart, Place } from "./types";

type Cell = [row: number, col: number];
type TextPart = Extract<MarkPart, { kind: "text" }>;
type CellsPart = Extract<MarkPart, { kind: "cells" }>;

/** How much is remembered of what is before and after some words. */
const AROUND = 32;
/** A card quotes a sentence or two, not a whole document. */
const QUOTED = 300;

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

/* ------------------------------------------------------------------ */
/* What is there                                                       */
/* ------------------------------------------------------------------ */

/** The text of every cell, all rows as long as the longest; none: not a table. */
export function gridOf(block: DocBlock): string[][] | undefined {
	const { rows } = block.props;
	if (block.type !== "table" || !Array.isArray(rows)) return undefined;
	const cells = rows.map((row) => (Array.isArray(row) ? row : []));
	const width = Math.max(0, ...cells.map((row) => row.length));
	if (!width) return undefined;
	return cells.map((row) =>
		Array.from({ length: width }, (_, col) =>
			// Tabs and breaks are what separates the cells of a quote.
			(Array.isArray(row[col]) ? row[col] : [])
				.map((run: { text: string }) => run.text)
				.join("")
				.replace(/[\t\r\n]/g, " "),
		),
	);
}

/** The text of cells, both ends included; cells that are not there are empty. */
export function cellsText(grid: string[][], from: Cell, to: Cell): string {
	const lines: string[] = [];
	for (let row = from[0]; row <= to[0]; row++) {
		const cells: string[] = [];
		for (let col = from[1]; col <= to[1]; col++)
			cells.push(grid[row]?.[col] ?? "");
		lines.push(cells.join("\t"));
	}
	return lines.join("\n");
}

/** What is right before and after some words, without half a character. */
export function aroundOf(
	text: string,
	from: number,
	to: number,
): [before: string, after: string] {
	let start = Math.max(0, from - AROUND);
	if (splitsPair(text, start)) start++;
	let end = Math.min(text.length, to + AROUND);
	if (splitsPair(text, end)) end--;
	return [text.slice(start, from), text.slice(to, end)];
}

export function textPart(block: DocBlock, from: number, to: number): TextPart {
	const text = textOf(block);
	return {
		kind: "text",
		block: block.id,
		from,
		to,
		quote: text.slice(from, to),
		around: aroundOf(text, from, to),
	};
}

export const cellsPart = (
	block: string,
	grid: string[][],
	from: Cell,
	to: Cell,
): CellsPart => ({
	kind: "cells",
	block,
	from,
	to,
	quote: cellsText(grid, from, to),
});

/** What a block is called when all of it is meant: a picture by its caption. */
export function blockQuote(block: DocBlock): string {
	if (hasText(block)) return textOf(block);
	const grid = gridOf(block);
	if (grid)
		return cellsText(grid, [0, 0], [grid.length - 1, grid[0].length - 1]);
	const { caption, alt, name } = block.props;
	for (const value of [caption, alt, name])
		if (typeof value === "string" && value) return value;
	return "";
}

/** A place as far as it exists: in order, inside its block, no half characters. */
function tidy(block: DocBlock, place: Place): Place {
	if (place.kind === "text" && hasText(block)) {
		const text = textOf(block);
		let from = clamp(Math.min(place.from, place.to), text.length);
		let to = clamp(Math.max(place.from, place.to), text.length);
		if (splitsPair(text, from)) from--;
		if (splitsPair(text, to)) to++;
		return { kind: "text", block: block.id, from, to };
	}
	const grid = place.kind === "cells" && gridOf(block);
	if (place.kind === "cells" && grid) {
		const [rows, cols] = [grid.length - 1, grid[0].length - 1];
		const { from, to } = place;
		return {
			kind: "cells",
			block: block.id,
			from: [
				clamp(Math.min(from[0], to[0]), rows),
				clamp(Math.min(from[1], to[1]), cols),
			],
			to: [
				clamp(Math.max(from[0], to[0]), rows),
				clamp(Math.max(from[1], to[1]), cols),
			],
		};
	}
	return { kind: "block", block: block.id };
}

const isEmpty = (place: Place) =>
	place.kind === "text" && place.from === place.to;

/**
 * Places with what is there now. Those of blocks that are gone are left out;
 * where no words are, it is the block: nothing cannot be found again.
 */
export function partsOf(
	blocks: readonly DocBlock[],
	places: readonly Place[],
): MarkPart[] {
	const byId = new Map(blocks.map((block) => [block.id, block]));
	return places.flatMap((given): MarkPart[] => {
		const block = byId.get(given.block);
		if (!block) return [];
		const place = tidy(block, given);
		if (place.kind === "text" && !isEmpty(place))
			return [textPart(block, place.from, place.to)];
		const grid = place.kind === "cells" && gridOf(block);
		if (place.kind === "cells" && grid)
			return [cellsPart(block.id, grid, place.from, place.to)];
		return [{ kind: "block", block: block.id, quote: blockQuote(block) }];
	});
}

/** What a card quotes: every part on its own line, cut when it is long. */
export function quoteOf(parts: readonly MarkPart[]): string {
	let quote = "";
	for (const part of parts) {
		const was = part.kind === "text" && part.lost && part.was;
		const text = (was || part.quote).trim();
		if (!text) continue;
		quote += (quote && "\n") + text;
		if (quote.length <= QUOTED) continue;
		const end = splitsPair(quote, QUOTED) ? QUOTED - 1 : QUOTED;
		return `${quote.slice(0, end).trimEnd()}…`;
	}
	return quote;
}

/* ------------------------------------------------------------------ */
/* Levels                                                              */
/* ------------------------------------------------------------------ */

function placeKey(place: Place): string {
	if (place.kind === "block") return JSON.stringify([place.block]);
	if (place.kind === "text")
		return JSON.stringify([place.block, place.from, place.to]);
	const { from, to } = place;
	return JSON.stringify([
		place.block,
		Math.min(from[0], to[0]),
		Math.min(from[1], to[1]),
		Math.max(from[0], to[0]),
		Math.max(from[1], to[1]),
	]);
}

/** Whether they are the same places, in any order. */
export function samePlaces(a: readonly Place[], b: readonly Place[]): boolean {
	if (a.length !== b.length) return false;
	const keys = new Set(b.map(placeKey));
	return a.every((place) => keys.has(placeKey(place)));
}

/** Which level these places are; -1 for none of them. */
export const levelIndex = (
	levels: readonly Level[],
	places: readonly Place[],
): number => levels.findIndex((level) => samePlaces(level.places, places));

/** A range without the space at its ends; as it is when it is only space. */
function trimmed(text: string, from: number, to: number): [number, number] {
	let [a, b] = [from, to];
	while (a < b && /\s/.test(text[a])) a++;
	while (b > a && /\s/.test(text[b - 1])) b--;
	return a < b ? [a, b] : [from, to];
}

/** As the editor has it (packages/folio/src/blocks/props.ts). */
function headingLevel(block: DocBlock): number {
	const level = Number(block.props.level);
	return Number.isInteger(level) && level >= 1 && level <= 6 ? level : 1;
}

/**
 * The section a block is in: from the heading above it, or itself, to the next
 * one that is not beneath that. What is before the first heading is one too.
 */
function sectionAt(
	blocks: readonly DocBlock[],
	index: number,
): [start: number, end: number] {
	let start = index;
	while (start >= 0 && blocks[start].type !== "heading") start--;
	const level = start < 0 ? 6 : headingLevel(blocks[start]);
	let end = start < 0 ? index + 1 : start + 1;
	while (
		end < blocks.length &&
		!(blocks[end].type === "heading" && headingLevel(blocks[end]) <= level)
	)
		end++;
	return [Math.max(0, start), end];
}

/** These give way to a level of the same size with a better name. */
const WEAK = new Set<LevelName>(["words", "row", "column", "section"]);

/**
 * The steps from the words that were chosen (`start`, or else `places`) up to
 * the section or the document. Several of the same size are one step.
 */
export function levelsOf(
	blocks: readonly DocBlock[],
	places: readonly Place[],
	start?: readonly Place[],
): Level[] {
	const index = new Map(blocks.map((block, i) => [block.id, i]));
	const existing = (list: readonly Place[]) =>
		list.flatMap((place) => {
			const at = index.get(place.block);
			return at === undefined ? [] : [tidy(blocks[at], place)];
		});
	const now = existing(places);
	const chosen = existing(start ?? []);
	const base = chosen.length ? chosen : now;
	if (!base.length) return [];

	/** The same for what covers the same words, however it says so. */
	const sizeOf = (list: readonly Place[]) => {
		const whole = new Set<string>();
		const pieces: Place[] = [];
		for (const place of list) {
			const block = blocks[index.get(place.block) as number];
			let all = place.kind === "block";
			if (place.kind === "text") {
				const text = textOf(block);
				const [from, to] = trimmed(text, place.from, place.to);
				const [first, last] = trimmed(text, 0, text.length);
				all = from <= first && to >= last;
				if (!all) pieces.push({ ...place, from, to });
			} else if (place.kind === "cells") {
				const grid = gridOf(block) ?? [[]];
				all =
					!place.from[0] &&
					!place.from[1] &&
					place.to[0] >= grid.length - 1 &&
					place.to[1] >= grid[0].length - 1;
				if (!all) pieces.push(place);
			}
			if (all) whole.add(place.block);
		}
		const keys = new Set([...whole].map((id) => JSON.stringify([id])));
		for (const place of pieces)
			if (!whole.has(place.block)) keys.add(placeKey(place));
		return [...keys].sort().join();
	};

	const levels: (Level & { size: string })[] = [];
	const add = (name: LevelName, list: Place[]) => {
		if (list.some(isEmpty)) return;
		const size = sizeOf(list);
		const same = levels.find((level) => level.size === size);
		if (!same) levels.push({ name, places: list, size });
		else if (WEAK.has(same.name)) Object.assign(same, { name, places: list });
	};
	const wholeBlock = (at: number): Place => ({
		kind: "block",
		block: blocks[at].id,
	});

	const touched = [
		...new Set(base.map((place) => index.get(place.block) as number)),
	].sort((a, b) => a - b);
	const block = blocks[touched[0]];
	const grid = gridOf(block);
	const single = touched.length === 1;

	add("words", base);
	if (single) {
		const words = base.flatMap((p) => (p.kind === "text" ? [p] : []));
		const cells = base.flatMap((p) => (p.kind === "cells" ? [p] : []));
		if (words.length === base.length)
			add(
				block.type === "code" ? "line" : "sentence",
				widened(block, words, block.type === "code" ? lineAt : sentenceAt),
			);
		if (cells.length === base.length && grid) {
			const [only] = cells;
			if (
				cells.length === 1 &&
				only.from[0] === only.to[0] &&
				only.from[1] === only.to[1]
			)
				add("cell", cells);
			const [bottom, right] = [grid.length - 1, grid[0].length - 1];
			add(
				"row",
				distinct(
					cells.map(
						(p): Place => ({
							...p,
							from: [p.from[0], 0],
							to: [p.to[0], right],
						}),
					),
				),
			);
			add(
				"column",
				distinct(
					cells.map(
						(p): Place => ({
							...p,
							from: [0, p.from[1]],
							to: [bottom, p.to[1]],
						}),
					),
				),
			);
		}
	}
	const name = grid ? "table" : block.content ? "paragraph" : "block";
	add(single ? name : "paragraph", touched.map(wholeBlock));

	const section: Place[] = [];
	let done = 0;
	for (const at of touched) {
		if (at < done) continue;
		const [from, to] = sectionAt(blocks, at);
		for (let i = from; i < to; i++) section.push(wholeBlock(i));
		done = to;
	}
	add("section", section);
	if (!single || block.content)
		add(
			"document",
			blocks.map((_, i) => wholeBlock(i)),
		);

	// Said the way it was given, so that it is known as the current one.
	const size = sizeOf(now);
	return levels.map((level) => ({
		name: level.name,
		places: level.size === size ? now : level.places,
	}));
}

const distinct = (places: Place[]): Place[] => [
	...new Map(places.map((place) => [placeKey(place), place])).values(),
];

/** Every range out to the sentences or lines it touches; what meets is one. */
function widened(
	block: DocBlock,
	places: { from: number; to: number }[],
	at: (text: string, offset: number) => [number, number],
): Place[] {
	const text = textOf(block);
	const ranges = places
		.map((place): [number, number] => {
			const [from, to] = trimmed(text, place.from, place.to);
			return [at(text, from)[0], at(text, Math.max(from, to - 1))[1]];
		})
		.sort((a, b) => a[0] - b[0]);
	const out: { kind: "text"; block: string; from: number; to: number }[] = [];
	for (const [from, to] of ranges) {
		const last = out[out.length - 1];
		if (last && from <= last.to) last.to = Math.max(last.to, to);
		else out.push({ kind: "text", block: block.id, from, to });
	}
	return out;
}
