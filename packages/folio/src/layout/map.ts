/**
 * Where things are on the page, and where there is room for one more: for who
 * cannot see it. All in percent of the width of the text, also downwards, from
 * the top of the first block that was measured. Nothing of the browser here:
 * `measure.ts` fills it.
 */

import { parseInline } from "../markdown/inline";
import { textOf } from "../model/inline";
import { boxesNamed, lastCell } from "../model/table";

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type Side = "right" | "left" | "above" | "below";
export const SIDES: readonly Side[] = ["right", "left", "above", "below"];
export type Corner = "top right" | "top left" | "bottom right" | "bottom left";
/** All that one can ask for. */
export type Where = Side | Corner | "center";
export const WHERE: readonly Where[] = [
	...SIDES,
	"top right",
	"top left",
	"bottom right",
	"bottom left",
	"center",
];
export const isCorner = (where?: Where): where is Corner =>
	where !== undefined && where.includes(" ");

/** A place in the text: words in a block, or all of it. */
export interface Near {
	block: string;
	/** As one sees them, without Markdown. */
	text?: string;
	/** Which one, where they are there more than once: 1 is the first. */
	nth?: number;
	/** In a table, also one with nothing in it: `B2`, a column `B`, a row `2`. */
	cell?: string;
	/**
	 * Not its words, but the page at its height, from one edge of the text to the
	 * other: `right` is the right edge then.
	 */
	page?: boolean;
}

export interface PlacedPart {
	id: string;
	box: Box;
	/**
	 * One sees through it (`data-open`), such as a stroke of a pen: it covers
	 * nothing. "line": nor does it take the room of its box.
	 */
	open?: string;
}

/** A cell of a table, counted from 0; a merged one has more `rows` or `cols`. */
export interface PlacedCell {
	row: number;
	col: number;
	rows: number;
	cols: number;
	box: Box;
	/** Its words in the text of the block. */
	from: number;
	to: number;
}

export interface PlacedBlock {
	id: string;
	type: string;
	/** It lies over the text and takes no room. */
	floats: boolean;
	box: Box;
	/** The line that a block which floats is drawn from, right before this one. */
	line: number;
	/** The same right after it. */
	end: number;
	/** All that can be read in it. */
	text: string;
	/** Where each letter of it is; null for what is not to be seen. */
	letters: readonly (Box | null)[];
	/** Pictures and the like. */
	solids: readonly Box[];
	/**
	 * In place of `solids` for something that belongs in it: the lines of a
	 * table, for there is room in its cells.
	 */
	inner?: readonly Box[];
	cells?: readonly PlacedCell[];
	/** What is in it by its own name (`data-id`), such as the notes of a drawing. */
	parts: readonly PlacedPart[];
}

export interface Found {
	block: string;
	/** One for each line. */
	lines: Box[];
	box: Box;
	from: number;
	to: number;
	/** What is put there goes into it, not beside it: a cell, or the page. */
	inside?: "cell" | "page";
}

export interface Fit extends Box {
	/** The block at whose height it is: what it is best kept at. */
	block: string;
	/** How well it stands there; below 12 nothing is covered. To compare sizes. */
	cost: number;
	side: Where | "over" | "in";
	/** This was asked for, and there is no room. */
	missed?: Where;
	/** That corner of the page, where something else is: it is beside that. */
	corner?: Box;
}

export interface Covered {
	block: string;
	/** Not for a picture. */
	text?: string;
	/** Something else that lies over the text. */
	over?: true;
}

const right = (box: Box) => box.x + box.w;
const bottom = (box: Box) => box.y + box.h;
const round = (value: number) => Math.round(value * 10) / 10;

/** So much is left free around it: what is drawn also moves the lines a little. */
const CLEAR = 0.6;

export function around(boxes: readonly Box[]): Box {
	const x = Math.min(...boxes.map((box) => box.x));
	const y = Math.min(...boxes.map((box) => box.y));
	return {
		x,
		y,
		w: Math.max(...boxes.map(right)) - x,
		h: Math.max(...boxes.map(bottom)) - y,
	};
}

const shared = (a: Box, b: Box) =>
	Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
	Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));

/** Letters as the lines that they are on. */
function inLines(letters: readonly (Box | null)[]): Box[] {
	const lines: Box[] = [];
	for (const box of letters) {
		if (!box) continue;
		const last = lines[lines.length - 1];
		const middle = box.y + box.h / 2;
		// Within the line, and further on: not the next cell, nor another line.
		if (
			last &&
			middle > last.y &&
			middle < bottom(last) &&
			box.x >= last.x - 0.5 &&
			box.x - right(last) < 4
		)
			lines[lines.length - 1] = around([last, box]);
		else lines.push(box);
	}
	return lines;
}

const clip = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}…` : text;

/** Room between a thing and the words it is beside. */
const GAP = 1.5;
/** So far from the edges of the page it is, where it can be anywhere across. */
const EDGE = 1.5;
/** What it costs to be on this side, where nobody said which. */
const LIKED: Record<Side, number> = { right: 0, left: 2, below: 3, above: 4 };

export class PageLayout {
	private readonly byId: Map<string, PlacedBlock>;
	private readonly lines = new Map<string, Box[]>();

	constructor(
		readonly blocks: readonly PlacedBlock[],
		/** Of the text, in pixels. */
		readonly width: number,
		/** The size of the text, in pixels. */
		readonly size = 16,
	) {
		this.byId = new Map(blocks.map((block) => [block.id, block]));
	}

	get(id: string): PlacedBlock | undefined {
		return this.byId.get(id);
	}

	/** The lines of its text as they are seen. */
	linesOf(block: PlacedBlock): Box[] {
		let lines = this.lines.get(block.id);
		if (!lines) {
			lines = inLines(block.letters);
			this.lines.set(block.id, lines);
		}
		return lines;
	}

	/** Where these words are. Text: what is wrong with the question. */
	find({ block: id, text, nth, cell, page }: Near): Found | string {
		const block = this.byId.get(id);
		if (!block) return `There is no block ${id} here.`;
		if (page) {
			const whole = this.find({ block: id, text, nth });
			if (typeof whole === "string") return whole;
			const box = { ...whole.box, x: 0, w: 100 };
			return { ...whole, lines: [box], box, inside: "page" };
		}
		if (cell !== undefined) return this.findCells(block, cell, text);
		if (!text) {
			const lines = [...this.linesOf(block), ...block.solids];
			const all = lines.length ? lines : [block.box];
			const { length } = block.text;
			return { block: id, lines: all, box: around(all), from: 0, to: length };
		}
		const places = (words: string) => {
			const found: number[] = [];
			for (
				let at = words ? block.text.indexOf(words) : -1;
				at >= 0;
				at = block.text.indexOf(words, at + words.length)
			)
				found.push(at);
			return found;
		};
		let words = text;
		let found = places(words);
		if (!found.length) {
			// As reading gives it, with its stars.
			words = textOf(parseInline(text));
			found = places(words);
		}
		const quoted = JSON.stringify(clip(text, 80));
		if (!found.length)
			return `These words are not in ${id}: ${quoted}. They are as one sees them, without Markdown.`;
		if (found.length > 1 && nth === undefined)
			return `These words are in ${id} ${found.length} times: ${quoted}. Say which with \`nth\`, or give more of the text around them.`;
		const from = found[(nth ?? 1) - 1];
		if (from === undefined)
			return `These words are in ${id} only ${found.length} times: ${quoted}.`;
		const to = from + words.length;
		const lines = inLines(block.letters.slice(from, to));
		if (!lines.length) return `These words of ${id} are not to be seen.`;
		return { block: id, lines, box: around(lines), from, to };
	}

	private findCells(block: PlacedBlock, name: string, text?: string) {
		const { id, cells = [] } = block;
		if (!cells.length) return `${id} is no table: it has no \`cell\`.`;
		const height = Math.max(...cells.map(({ row, rows }) => row + rows));
		const width = Math.max(...cells.map(({ col, cols }) => col + cols));
		const named = boxesNamed(name, height, width);
		if (!named)
			return `There is no cell ${JSON.stringify(name)}: this table has A1:${lastCell(height, width)}. The first row is 1, also where it is a header.`;
		const own = cells.filter(({ row, col, rows, cols }) =>
			named.some(
				({ r0, r1, c0, c1 }) =>
					row <= r1 && row + rows > r0 && col <= c1 && col + cols > c0,
			),
		);
		if (text) {
			const at = own.find(({ from, to }) =>
				block.text.slice(from, to).includes(text),
			);
			if (!at)
				return `These words are not in ${name}: ${JSON.stringify(clip(text, 80))}.`;
			const from = block.text.indexOf(text, at.from);
			const lines = inLines(block.letters.slice(from, from + text.length));
			if (lines.length)
				return {
					block: id,
					lines,
					box: around(lines),
					from,
					to: from + text.length,
				};
		}
		const box = around(own.map((each) => each.box));
		const written = ({ from, to }: PlacedCell) => to > from;
		const words = own.filter(written);
		// Nothing is written there: it goes with the nearest words of its row.
		const [first] = own;
		const row = cells
			.filter((each) => written(each) && each.row === first.row)
			.sort(
				(a, b) => Math.abs(a.col - first.col) - Math.abs(b.col - first.col),
			);
		const full = words.length ? words : row.slice(0, 1);
		return {
			block: id,
			lines: [box],
			box,
			from: full.length ? Math.min(...full.map(({ from }) => from)) : 0,
			to: full.length ? Math.max(...full.map(({ to }) => to)) : 0,
			inside: "cell" as const,
		};
	}

	/** The block with text at this height; the nearest one where there is none. */
	at(y: number): string {
		let found = "";
		for (const { id, floats, line } of this.blocks)
			if (!floats && (!found || line <= y)) found = id;
		return found;
	}

	/**
	 * What is to stay free: `except` is what is about to be moved itself, `within`
	 * the block that something is put beside words in; at a corner of that only
	 * its words are, for there it may lie over the edge.
	 */
	private taken(
		except?: ReadonlySet<string>,
		within?: string,
		corner = false,
	): Box[] {
		return this.blocks.flatMap((block) => {
			if (except?.has(block.id)) return [];
			if (!block.floats) {
				const { inner, solids, id } = block;
				const lines = this.linesOf(block);
				if (id !== within) return [...lines, ...solids];
				return [...lines, ...(corner || inner ? [] : solids)];
			}
			const parts = block.parts.filter(
				({ id, open }) => open !== "line" && !except?.has(id),
			);
			return block.parts.length ? parts.map(({ box }) => box) : block.solids;
		});
	}

	/**
	 * Where something of this size goes beside these words: over as little as
	 * possible, then near, then on the side that was asked for or is usual.
	 * `except`: ids of blocks or of parts that make room; `also`: what is about to
	 * be there.
	 *
	 * `elsewhere`: the same blocks on a page of another width. It should be free
	 * there too, for letters keep their size where the text is narrower, and what
	 * is beside them does not. `at`: where a box from here is there, in something
	 * that is kept at this block (`anchor`, or the one that it ends up at).
	 */
	fit(
		size: { w: number; h: number },
		near: Found,
		{
			side,
			except,
			also = [],
			anchor,
			exact,
			elsewhere,
		}: {
			side?: Where;
			except?: readonly string[];
			also?: readonly Box[];
			anchor?: string;
			/** Right there, only not over the edge of the page. */
			exact?: boolean;
			elsewhere?: {
				layout: PageLayout;
				at(box: Box, block: string): Box;
			};
		} = {},
	): Fit {
		const { box: target } = near;
		const w = Math.min(size.w, 100);
		const { h } = size;
		if (exact) {
			const x = Math.max(0, Math.min(target.x, 100 - w));
			const y = Math.max(0, target.y);
			const block = anchor ?? this.at(y + h / 2);
			return { x, y, w, h, block, cost: 0, side: "over" };
		}
		const reach = Math.max(24, h);
		const corner = isCorner(side);
		/** Into it: a cell, the page, or the middle of anything. */
		const inside = near.inside ?? (side === "center" ? "middle" : undefined);
		const free = new Set(except);
		const taken = [
			...this.taken(free, near.block, corner || Boolean(inside)),
			...also,
		].filter(
			(box) =>
				bottom(box) > target.y - h - reach &&
				box.y < bottom(target) + h + reach,
		);
		const area = w * h || 1;
		/** Of the table that the words are in: over one is better than outside. */
		const rules =
			corner || inside ? [] : (this.byId.get(near.block)?.inner ?? []);
		const there =
			elsewhere?.layout.taken(free, near.block, corner || Boolean(inside)) ??
			[];
		/** One still sees a picture with something on its corner, but not on more. */
		const seen =
			corner && !this.byId.get(near.block)?.inner
				? (this.byId.get(near.block)?.solids ?? [])
				: [];
		/** Lines of text, and of a table, that one has to look across to it. */
		const others = taken.filter((each) => !shared(each, target));
		const across = (box: Box, gapX: number, gapY: number) => {
			if (!gapX && !gapY) return 0;
			const x = Math.min(box.x, target.x);
			const between = gapY
				? {
						x,
						y: box.y > target.y ? bottom(target) : bottom(box),
						w: Math.max(right(box), right(target)) - x,
						h: gapY,
					}
				: {
						x: box.x > target.x ? right(target) : right(box),
						y: target.y,
						w: gapX,
						h: target.h,
					};
			const isBetween = (each: Box) =>
				shared(each, between) >
				0.5 * Math.min(each.w, between.w) * Math.min(each.h, between.h);
			return others.filter(isBetween).length;
		};
		const costOf = (box: Box, all: readonly Box[], by = 1, close = 0) => {
			let over = 0;
			let touched = 0;
			const wider = {
				x: box.x - CLEAR,
				y: box.y - CLEAR,
				w: box.w + 2 * CLEAR,
				h: box.h + 2 * CLEAR,
			};
			for (const each of all) {
				over += shared(box, each);
				touched += shared(wider, each);
			}
			const part = over / (area * by);
			// Two words are two words, however large the thing on them is.
			const covers = part > 0.002 ? 12 + Math.max(150 * part, 3 * over) : 0;
			return covers + close * (touched - over);
		};
		const steps = (from: number, to: number, own: readonly number[]) => {
			const all = own.filter((at) => at >= from && at <= to);
			const step = Math.max(1, (to - from) / 120);
			for (let at = from; at < to; at += step) all.push(at);
			return [...all, to];
		};
		const middle = target.y + target.h / 2 - h / 2;
		/** Not at the very edge of the page. */
		const clamp = (x: number) => Math.min(Math.max(x, EDGE), 100 - EDGE);
		/** The corner that was asked for, or the edge. */
		const point = {
			x: clamp(side?.includes("right") ? right(target) : target.x),
			y:
				side === "below" || side?.includes("bottom")
					? bottom(target)
					: target.y,
		};
		/** How far this is from there. */
		const cornerCost = (box: Box) => {
			const x = Math.abs(box.x + box.w / 2 - point.x);
			const y = Math.abs(box.y + box.h / 2 - point.y);
			return (
				2 * Math.hypot(Math.max(0, x - box.w / 2), Math.max(0, y - box.h / 2)) +
				0.25 * Math.hypot(x, y) +
				// Nearer to another corner it would be at that one.
				(x > Math.max(target.w / 2, box.w) ? 60 : 0) +
				(y > Math.max(target.h / 2, box.h * 1.5) ? 60 : 0)
			);
		};
		/** Where in it that is, for the box itself. */
		const pad = inside === "page" ? EDGE : 0.5;
		const own = {
			x: side?.includes("left")
				? target.x + pad
				: side?.includes("right")
					? right(target) - pad - w
					: target.x + target.w / 2 - w / 2,
			y:
				side === "above" || side?.includes("top")
					? target.y
					: side === "below" || side?.includes("bottom")
						? bottom(target) - h
						: middle,
		};
		/** Across the page is what was asked for, and in a cell to be in it. */
		const insideCost = (box: Box) => {
			const x = Math.abs(box.x - own.x);
			const y = Math.abs(box.y - own.y);
			// A heading in the corner: rather right of it than under the text. At
			// the foot of the page there is room under the last line.
			if (inside === "page")
				return corner && side?.startsWith("top")
					? 0.6 * x + 1.5 * y
					: 1.5 * x + 0.6 * y;
			const out =
				1 - shared(box, target) / (Math.min(area, target.w * target.h) || 1);
			return (side ? 0.8 : 0.15) * (x + y) + 30 * Math.max(0, out);
		};
		const isAtCorner = (box: Box) => {
			const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
			const far = Math.hypot(
				Math.max(0, Math.abs(x - point.x) - box.w / 2),
				Math.max(0, Math.abs(y - point.y) - box.h / 2),
			);
			const isRight = x > target.x + target.w / 2;
			return (
				far < 4 && (target.w < box.w || isRight === side?.includes("right"))
			);
		};
		const xs = steps(0, 100 - w, [
			own.x,
			right(target) + GAP,
			target.x - w - GAP,
			target.x + target.w / 2 - w / 2,
			target.x,
			point.x - w / 2,
			point.x - w,
			100 - EDGE - w,
			EDGE,
		]);
		// Above the first block here it is not known what is there, or it is the edge.
		const top = Math.max(0, target.y - h - reach);
		const ys = steps(top, bottom(target) + reach, [
			own.y,
			middle,
			target.y - h - GAP,
			bottom(target) + GAP,
			point.y - h / 2,
			point.y - h,
			point.y,
		]);
		const first = Math.max(0, middle);
		let best: Fit = {
			x: 0,
			y: first,
			w,
			h,
			side: "over",
			block: anchor ?? this.at(first + h / 2),
			cost: Number.POSITIVE_INFINITY,
		};
		let least = Number.POSITIVE_INFINITY;
		for (const y of ys) {
			const block = anchor ?? this.at(y + h / 2);
			for (const x of xs) {
				const box = { x, y, w, h };
				const away = {
					right: x - right(target),
					left: target.x - x - w,
					below: y - bottom(target),
					above: target.y - y - h,
				};
				const at = SIDES.reduce((a, b) => (away[b] > away[a] ? b : a));
				const gapX = Math.max(away.right, away.left, 0);
				const gapY = Math.max(away.below, away.above, 0);
				let cost = 0;
				if (inside) cost += insideCost(box);
				else if (corner) cost += cornerCost(box);
				else {
					cost += 2 * Math.abs(Math.hypot(gapX, gapY) - GAP);
					cost += side ? (at === side ? 0 : 60) : LIKED[at];
					// No room on that side, as beside a table: then towards it.
					if (side && at !== side)
						cost +=
							side === "right" || side === "left"
								? Math.abs(x + w / 2 - point.x) * 0.5
								: Math.abs(y + h / 2 - point.y) * 0.5;
				}
				if (!inside && (corner || at === "above" || at === "below"))
					// Not at the very edge of the page, with room on the other side.
					cost += Math.max(0, EDGE - Math.min(x, 100 - x - w));
				if (!corner && !inside)
					cost +=
						at === "right" || at === "left"
							? Math.abs(y - middle) * 0.4
							: Math.max(0, target.x - x - w / 2, x + w / 2 - right(target)) *
									0.4 +
								// Over or under something wide: rather at its middle.
								Math.abs(x + w / 2 - target.x - target.w / 2) * 0.03;
				if (cost >= least) continue;
				if (near.to > near.from)
					cost += 5 * rules.filter((each) => shared(box, each) > 0).length;
				for (const each of seen) {
					const part = shared(box, each) / (each.w * each.h || 1);
					if (part > 0.1) cost += 14 + 100 * part;
				}
				const onTarget = corner || inside ? 0 : shared(box, target) / area;
				if (onTarget > 0.002) cost += 40 + 200 * onTarget;
				cost += costOf(box, taken);
				if (cost >= least) continue;
				if (elsewhere) {
					const other = elsewhere.at(box, block);
					cost += costOf(other, there, (other.w * other.h) / area, 3);
				}
				if (cost >= least) continue;
				if (!inside) cost += 9 * across(box, gapX, gapY);
				if (cost >= least) continue;
				least = cost;
				const over = onTarget > 0.002;
				const where = inside ? (side ?? "in") : corner ? side : at;
				const isThere = inside
					? Math.abs(x - own.x) < (inside === "page" && corner ? 5 : 15) &&
						Math.abs(y - own.y) < Math.max(12, h)
					: corner
						? isAtCorner(box)
						: at === side &&
							!over &&
							// Some lines further down is not beside it any more.
							(at === "right" || at === "left"
								? gapY <= 4
								: gapX <= 4 && gapY <= 8);
				best = {
					...box,
					side: over ? "over" : where,
					block,
					cost,
					...(side && !isThere && { missed: side }),
				};
			}
		}
		// The corner itself, for one that tells what is there.
		if (inside === "page" && corner && best.missed)
			best.corner = { x: Math.max(0, own.x), y: Math.max(0, own.y), w, h };
		return best;
	}

	/** What cannot be read or seen any more with something there. */
	covers(box: Box, except: readonly string[] = []): Covered[] {
		const covered: Covered[] = [];
		const isUnder = (each: Box) => shared(box, each) > each.w * each.h * 0.3;
		for (const block of this.blocks) {
			if (except.includes(block.id)) continue;
			if (block.floats) {
				const inside = block.parts.length
					? block.parts.filter(({ id }) => !except.includes(id))
					: block.solids.map((box) => ({ id: block.id, box }));
				// Laid on a corner of one another they are both still seen.
				for (const part of inside)
					if (isUnder(part.box)) covered.push({ block: part.id, over: true });
				continue;
			}
			let text = "";
			let last = -1;
			block.letters.forEach((letter, i) => {
				if (!letter || !isUnder(letter)) return;
				if (last >= 0 && i > last + 1 && block.text.slice(last + 1, i).trim())
					text += " … ";
				text += block.text[i];
				last = i;
			});
			if (text.trim()) covered.push({ block: block.id, text: clip(text, 80) });
			// Of a table only its words; the rest of it is room.
			else if (
				!block.inner &&
				// One still sees a picture that has something on its corner.
				block.solids.some(
					(each) => shared(box, each) > Math.max(1, each.w * each.h * 0.12),
				)
			)
				covered.push({ block: block.id });
		}
		return covered;
	}

	/** Whether it reaches over the edge of the text. */
	isOutside = ({ x, w }: Box) => x < -0.5 || x + w > 100.5;

	/** The page in words, for a model that has to arrange something itself. */
	map(): string {
		const n = (value: number) => String(Math.round(value));
		const span = (from: number, to: number) => `${n(from)}–${n(to)}`;
		const at = (box: Box) =>
			`x ${span(box.x, right(box))}, y ${span(box.y, bottom(box))}`;
		return this.blocks
			.map((block) => {
				if (block.floats) {
					const inside = block.parts.length
						? block.parts.map(({ id, box }) => `[${id}] ${at(box)}`)
						: block.solids.map(at);
					return `[${block.id}] ${block.type} over the text: ${inside.join("; ") || "nothing"}`;
				}
				const lines = this.linesOf(block);
				const all = [...lines, ...block.solids];
				if (!all.length)
					return `[${block.id}] ${block.type}, empty, y ${span(block.box.y, bottom(block.box))}`;
				const box = around(all);
				const rows = block.solids.length ? 0 : lines.length;
				const free = 100 - right(box);
				// A short last line leaves room that the longest one does not show.
				const last = lines[lines.length - 1];
				const says = block.text.replace(/\s+/g, " ").trim();
				return [
					`[${block.id}] ${block.type}`,
					at(box),
					...(rows ? [`${rows} ${rows === 1 ? "line" : "lines"}`] : []),
					...(free >= 5
						? [`free on the right from ${n(right(box))}`]
						: rows > 1 && 100 - right(last) >= 15
							? [`its last line free from ${n(right(last))}`]
							: []),
					...(says ? [`“${clip(says, 40)}”`] : []),
				].join(", ");
			})
			.join("\n");
	}

	/**
	 * Where a block that floats is kept so that something in it is at this
	 * height and moves with the block it belongs to: before that one, where typing
	 * in it does not move it; after it at the beginning of a document, for the
	 * first block has a look of its own that depends on being first.
	 */
	keptAt(id: string, y: number, isFirst: boolean) {
		const block = this.byId.get(id);
		if (!block) return null;
		return isFirst
			? { after: true, y: round(y - block.end) }
			: { after: false, y: round(y - block.line) };
	}
}
