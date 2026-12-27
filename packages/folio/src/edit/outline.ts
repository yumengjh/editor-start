/**
 * The headings of a document, as many as one can take in at once. Of a long one
 * the upper levels come first, with how much is beneath each: one goes on from
 * there, as in a book.
 */
import type { Block } from "../core";

interface Heading {
	id: string;
	level: number;
	text: string;
}
export interface OutlinedHeading extends Heading {
	/** Blocks up to the next heading that is not beneath it, itself among them. */
	blocks: number;
	/** Headings beneath it that are not told. */
	more?: number;
}
export interface Outlined {
	headings: OutlinedHeading[];
	/** Where to go on, when there are more. */
	next?: string;
}

/** Letters of the headings in one answer. */
export const OUTLINE_MOST = 16_000;
const LONGEST = 200;

const sizeOf = (heading: OutlinedHeading) => JSON.stringify(heading).length + 1;

/** `null`: there is no such heading. */
export function outlined(
	blocks: readonly Block[],
	headings: readonly Heading[],
	{
		section,
		from,
		most = OUTLINE_MOST,
		size = sizeOf,
	}: {
		/** Only what is beneath this one. */
		section?: string;
		from?: string;
		most?: number;
		size?: (heading: OutlinedHeading) => number;
	} = {},
): Outlined | null {
	const index = new Map(blocks.map(({ id }, i) => [id, i]));
	const placed = headings.map((heading) => ({
		...heading,
		at: index.get(heading.id) ?? 0,
	}));
	/** The first after it that is not beneath it. */
	const ends: number[] = new Array(placed.length);
	const open: number[] = [];
	for (let i = 0; i <= placed.length; i++) {
		while (
			open.length &&
			(i === placed.length ||
				placed[i].level <= placed[open[open.length - 1]].level)
		)
			ends[open.pop() as number] = i;
		open.push(i);
	}
	let start = 0;
	let stop = placed.length;
	if (section !== undefined) {
		const at = placed.findIndex(({ id }) => id === section);
		if (at < 0) return null;
		start = at + 1;
		stop = ends[at];
	}
	const all = placed.slice(start, stop).map(({ at, text, ...rest }, i) => ({
		id: rest.id,
		level: rest.level,
		text: text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text,
		blocks: (placed[ends[start + i]]?.at ?? blocks.length) - at,
	}));
	/** Those down to a level, each with how many are left out beneath it. */
	const downTo = (level: number) => {
		const told: OutlinedHeading[] = [];
		for (const heading of all) {
			if (heading.level <= level || !told.length) told.push({ ...heading });
			else {
				const last = told[told.length - 1];
				last.more = (last.more ?? 0) + 1;
			}
		}
		return told;
	};
	const total = (told: OutlinedHeading[]) =>
		told.reduce((sum, heading) => sum + size(heading), 0);
	const levels = [...new Set(all.map(({ level }) => level))].sort(
		(a, b) => b - a,
	);
	let told: OutlinedHeading[] = [];
	for (const level of levels) {
		told = downTo(level);
		if (total(told) <= most) break;
	}
	let first = 0;
	if (from !== undefined) {
		first = told.findIndex(({ id }) => id === from);
		if (first < 0) return null;
	}
	let end = first;
	for (let left = most; end < told.length; end++) {
		left -= size(told[end]);
		if (left < 0 && end > first) break;
	}
	return {
		headings: told.slice(first, end),
		...(end < told.length && { next: told[end].id }),
	};
}
