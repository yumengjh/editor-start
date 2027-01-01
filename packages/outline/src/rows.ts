import type { Block, Heading, Headings } from "./editor";

/** A heading as a list shows it. */
export interface Row {
	id: string;
	text: string;
	/** How many it lies beneath, whatever levels were left out. */
	depth: number;
	/** The first, with all the others beneath it: the title. */
	title: boolean;
	/** Whether what is beneath it shows; undefined where nothing is. */
	open?: boolean;
	/** The text in view belongs to it, or to one that is folded into it. */
	marked: boolean;
}

/** All of them are beneath the first: folding that would leave nothing. */
const isTitled = (headings: readonly Heading[]) =>
	headings.length > 1 &&
	headings.every(({ level }, i) => !i || level > headings[0].level);

/** Those with something beneath them, which can be folded. */
export const parentsOf = (headings: readonly Heading[]): string[] => {
	const titled = isTitled(headings);
	return headings
		.filter(
			({ level }, i) => headings[i + 1]?.level > level && !(titled && i === 0),
		)
		.map(({ id }) => id);
};

/** Deeper than this they are all moved in as much. */
const DEEPEST = 6;

export function rowsOf(
	{ headings, current }: Headings,
	folded: ReadonlySet<string>,
): Row[] {
	const parents = new Set(parentsOf(headings));
	const titled = isTitled(headings);
	const rows: Row[] = [];
	const above: number[] = [];
	/** What is deeper than this is folded. */
	let under = Number.POSITIVE_INFINITY;
	headings.forEach(({ id, text, level }, i) => {
		while (above.length && above[above.length - 1] >= level) above.pop();
		// The title is above all of it: that needs no room.
		const depth = above.length - (titled && i ? 1 : 0);
		above.push(level);
		if (level > under) {
			if (id === current) rows[rows.length - 1].marked = true;
			return;
		}
		const open = parents.has(id) ? !folded.has(id) : undefined;
		rows.push({
			id,
			text,
			depth: Math.min(depth, DEEPEST),
			title: titled && i === 0,
			open,
			marked: id === current,
		});
		under = open === false ? level : Number.POSITIVE_INFINITY;
	});
	return rows;
}

/**
 * Which of them get a dash, where there is no room for all: the deepest levels
 * go first. Are there too many of a single one, every second of these, or third.
 */
export function thinned(headings: readonly Heading[], most: number): number[] {
	let left = headings.map((_, i) => i);
	while (left.length > most) {
		const levels = left.map((i) => headings[i].level);
		const deepest = Math.max(...new Set(levels));
		const higher = left.filter((i) => headings[i].level < deepest);
		// The title by itself leads nowhere.
		if (higher.length < 2) break;
		left = higher;
	}
	if (left.length <= most) return left;
	const step = Math.ceil(left.length / Math.max(1, most));
	return left.filter((_, k) => k % step === 0);
}

/** The place in `shown` of a heading, or of the last one before it. */
export function nearest(shown: readonly number[], index: number): number {
	let at = 0;
	while (at + 1 < shown.length && shown[at + 1] <= index) at++;
	return at;
}

/** Of their full length of 26px: 26 under the pointer, then about 20, 15, 10 and 6. */
export const long = (far: number) =>
	(6 + 20 * Math.max(0, 1 - far / 4) ** 1.2) / 26;

const ENOUGH = 140;

/** How the part under a heading begins; without a text of its own: what is beneath it. */
export function beginning(
	blocks: readonly Block[],
	headings: readonly Heading[],
	index: number,
): string {
	const { id, level } = headings[index];
	let text = "";
	for (
		let i = blocks.findIndex((block) => block.id === id) + 1;
		i > 0 && i < blocks.length && text.length < ENOUGH;
		i++
	) {
		if (blocks[i].type === "heading") break;
		const words = (blocks[i].content ?? [])
			.map((run) => run.text)
			.join("")
			.replace(/\s+/g, " ")
			.trim();
		if (words) text += `${text && " "}${words}`;
	}
	if (text) return text.slice(0, ENOUGH * 2);
	const under: string[] = [];
	for (let i = index + 1; headings[i]?.level > level && under.length < 12; i++)
		if (headings[i].text) under.push(headings[i].text);
	return under.join(" · ");
}
