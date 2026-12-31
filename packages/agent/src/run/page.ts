/**
 * Puts things beside words on the page. The model says which words; where they
 * are and where there is room is worked out here, and what became of it is told
 * in words, for most models cannot look at it.
 */
import { floats, newId } from "@yumg/yueditor/core";
import {
	around,
	type Box,
	type Covered,
	type Edit,
	type Fit,
	type Found,
	follow,
	isCorner,
	LayoutWords,
	type Look,
	type Near,
	type PageLayout,
	type PageTool,
	type PlacedBlock,
	type PlacedCell,
	type ToolSchema,
	WHERE,
	type Where,
} from "@yumg/yueditor/edit";
import { gridOf } from "../places";
import { foundPlaces } from "../state";
import { hasText, textOf } from "../text";
import type { DocBlock } from "../types";
import type { Desk } from "./host";

/** How wide the text is on a usual phone and in a usual window, in pixels. */
export const PHONE = 350;
const WINDOW = 736;
/** Whoever has the note has it on the other one as well. */
const isPhone = ({ width }: PageLayout) => width < (PHONE + WINDOW) / 2;
const otherWidth = (layout: PageLayout) => (isPhone(layout) ? WINDOW : PHONE);

export interface NearArgs {
	near?: Near;
	side?: Where;
}

export const near: ToolSchema = {
	type: "object",
	description:
		'Beside which words, such as `{"block":"b1","text":"Friday"}`; without `text` beside the whole block.',
	properties: {
		block: { type: "string", maxLength: 128, description: "Its id." },
		text: {
			type: "string",
			maxLength: 500,
			description: "As one sees them, without Markdown.",
		},
		nth: {
			type: "integer",
			minimum: 1,
			description: "Which one, where they are there more than once.",
		},
		cell: {
			type: "string",
			maxLength: 20,
			description:
				"Into this cell of a table, also an empty one: `B2`; a column `B`, a row `2`. The header is row 1.",
		},
		page: {
			type: "boolean",
			description:
				"The whole width of the page at the height of `block`, in place of its words: with `side` `left` it is at the left edge, with `top right` in that corner. Also for “on the right” or “at the edge” where no words are named that it is to be beside. A corner is always that of the whole note, its beginning or end, and needs no `block` or `mark`; where words are in it, such as a heading, it is put beside them for you, and you are told.",
		},
	},
	required: ["block"],
	additionalProperties: false,
};
export const side: ToolSchema = {
	type: "string",
	enum: [...WHERE],
	description:
		"Of `near`. `top right` and the like: at that corner of it, such as of a table or a picture; `center`: in the middle of it. The right of a short line is where its words end: for the right or left of the page itself say `page` in `near`. Of a sticker that is there, without `near`: to that side of the page, at the height it is at, or to that corner of the page. Without it: where there is most room.",
};
/** A place that a tool takes, whoever brought it: words of a block. */
const isPlace = ({ type, properties }: ToolSchema) =>
	type === "object" && Boolean(properties?.block && properties.text);

/** Every place in it can also be said with the number of a mark. */
export function withMarks(schema: ToolSchema): ToolSchema {
	const next: ToolSchema = { ...schema };
	if (schema.items) next.items = withMarks(schema.items);
	if (schema.properties)
		next.properties = Object.fromEntries(
			Object.entries(schema.properties).map(([key, each]) => [
				key,
				withMarks(each),
			]),
		);
	if (!isPlace(schema)) return next;
	next.properties = {
		mark: {
			type: "integer",
			minimum: 1,
			description:
				"In place of `block`: the words at the mark with this number. With `text`: these words in them.",
		},
		...next.properties,
	};
	next.required = schema.required?.filter((key) => key !== "block");
	return next;
}

/** The place in the text that the mark is at, for `find` of a layout. */
function atMark(desk: Desk, no: number, text?: string): Near | string {
	const mark = desk.marks().find((each) => each.no === no);
	if (!mark)
		return `There is no mark ${no}. \`list_marks\` has those that are there.`;
	const places = foundPlaces(mark);
	if (!places.length)
		return `The words of mark ${no} are not in the note any more. Say a \`block\` and words of it, from reading. For the page itself leave \`mark\` out: \`{"page":true}\`.`;
	const blocks = desk.document();
	for (const place of places) {
		const block = blocks.find(({ id }) => id === place.block);
		if (!block) continue;
		const whole = textOf(block);
		let near: Near = { block: block.id };
		/** Of these words in it, in the order they stand there. */
		const nthAt = (words: string, all: string, at: number) =>
			all.slice(0, at).split(words).length;
		if (place.kind === "text") {
			const said = whole.slice(place.from, place.to);
			const at = text === undefined ? 0 : said.indexOf(text);
			if (at < 0) continue;
			const words = text ?? said.trim();
			const from = place.from + (text === undefined ? said.indexOf(words) : at);
			near = words
				? { ...near, text: words, nth: nthAt(words, whole, from) }
				: near;
		} else if (place.kind === "cells") {
			const grid = gridOf(block) ?? [];
			const [row, col] = place.from;
			const cells = grid.slice(row, place.to[0] + 1).flatMap((each, i) =>
				each.slice(col, place.to[1] + 1).map((words, j) => ({
					words,
					before: [...grid.slice(0, row + i).flat(), ...each.slice(0, col + j)],
				})),
			);
			const cell = cells.find(({ words }) =>
				text === undefined ? words.trim() : words.includes(text),
			);
			if (!cell && text !== undefined) continue;
			const words = text ?? cell?.words.trim();
			if (cell && words) {
				const before = cell.before.join("\n");
				near = {
					...near,
					text: words,
					nth: nthAt(words, before, before.length),
				};
			}
		} else if (text !== undefined) {
			if (hasText(block) && !whole.includes(text)) continue;
			near.text = text;
		}
		return near;
	}
	return `These words are not at mark ${no}: ${JSON.stringify(text)}.`;
}

/**
 * Models take the id of the line above now and then, and write the words right:
 * where these are in one other block only, that one is meant.
 */
function whereSaid(desk: Desk, { block, text = "" }: Near): string {
	const has = (it: DocBlock) =>
		textOf(it).includes(text) ||
		gridOf(it)?.some((row) => row.some((cell) => cell.includes(text)));
	const blocks = desk.blocks();
	const said = blocks.find(({ id }) => id === block);
	// Words with stars and the like are found later.
	if (said && has(said)) return block;
	const others = blocks.filter(has);
	return others.length === 1 ? others[0].id : block;
}

/**
 * The page without a block: where it begins, or ends for something at its foot.
 * A corner of it is always that of the whole page, whatever else was said.
 */
function onPage(desk: Desk, near: Partial<Near>, side: unknown) {
	const { mark, item, ...rest } = near as Record<string, unknown>;
	if (!near.page) return near;
	const isAt = near.block !== undefined || mark !== undefined;
	if (!isCorner(side as Where) && (isAt || item !== undefined)) return near;
	const text = desk.blocks().filter((block) => !floats(block));
	const isLow = side === "below" || String(side).startsWith("bottom");
	const at = isLow ? text.length - 1 : side === "center" ? text.length >> 1 : 0;
	const { text: _, nth: __, cell: ___, ...page } = rest;
	return { ...page, block: text[at]?.id };
}

/** The same with blocks in place of marks; text: what is wrong. */
export function withoutMarks<T>(
	desk: Desk,
	schema: ToolSchema | undefined,
	value: T,
): T | string {
	if (!schema || typeof value !== "object" || value === null) return value;
	if (Array.isArray(value)) {
		const all = value.map((each) => ({
			made: withoutMarks(desk, schema.items, each),
			each,
		}));
		const bad = all.find(
			({ made, each }) => typeof made === "string" && typeof each !== "string",
		);
		return bad
			? (bad.made as string)
			: (all.map(({ made }) => made) as unknown as T);
	}
	const { mark, ...rest } = value as Record<string, unknown>;
	if (isPlace(schema) && mark !== undefined) {
		if (rest.block !== undefined)
			return "A place is at a `mark` or in a `block`, not both.";
		const near = atMark(desk, mark as number, rest.text as string | undefined);
		return typeof near === "string" ? near : ({ ...rest, ...near } as T);
	}
	if (isPlace(schema) && rest.block !== undefined && rest.text)
		return { ...rest, block: whereSaid(desk, rest as unknown as Near) } as T;
	const next: Record<string, unknown> = {};
	const { side, near, move } = value as Record<string, unknown>;
	const own = schema.properties?.near;
	const isOpen = !near || !Object.keys(near).length;
	// "Top left" and nothing else: of the page.
	if (own && isPlace(own) && isCorner(side as Where) && isOpen && !move)
		return withoutMarks(desk, schema, { ...value, near: { page: true } });
	for (const [key, given] of Object.entries(value)) {
		const own = schema.properties?.[key];
		const each =
			own && isPlace(own) && given ? onPage(desk, given as Near, side) : given;
		const made = withoutMarks(desk, own, each);
		if (typeof made === "string" && typeof each !== "string") return made;
		next[key] = made;
	}
	return next as T;
}

const ofSticker = (schema: ToolSchema): ToolSchema => ({
	...schema,
	description: `Of a sticker, to lie over the text. ${schema.description}`,
});
export const nearFields: Record<string, ToolSchema> = {
	near: withMarks(ofSticker(near)),
	side,
};

/**
 * Where a block is kept that floats and is to be at this height of the page:
 * after which other one, `null` for the beginning, and how far down from there.
 */
export function keptBeside(
	blocks: readonly DocBlock[],
	layout: PageLayout,
	block: string,
	y: number,
	self?: string,
): { after: string | null; y: number } | null {
	const others = blocks.filter(({ id }) => id !== self);
	const at = others.findIndex(({ id }) => id === block);
	const kept = layout.keptAt(block, y, at === 0);
	if (!kept) return null;
	return {
		after: kept.after ? block : (others[at - 1]?.id ?? null),
		y: kept.y,
	};
}

export async function beside(
	desk: Desk,
	/** Without it: the page, at the height that `self` is at. */
	asked: Near | undefined,
	{
		size,
		smaller = [],
		side,
		self,
		also,
		given,
	}: {
		/** In percent of the text; `ratio` is the width divided by the height. */
		size: { w: number; ratio?: number };
		/** It may also be as wide as these, where there is little room. */
		smaller?: readonly number[];
		side?: Where;
		/** The block that is there already and moves. */
		self?: string;
		also?: readonly Box[];
		/** What else was said of it. */
		given: Look;
	},
): Promise<
	| string
	| {
			/** `undefined`: it is there already. */
			after?: string | null;
			box: Box;
			fitted: Fitted;
			look: Pick<Look, "place" | "x" | "y" | "width">;
	  }
> {
	if (!desk.measure) return "Nothing can be put `near` something here.";
	const blocks = desk.blocks();
	let near: Near | string;
	if (asked && Object.keys(asked).length)
		near = withoutMarks(
			desk,
			nearFields.near,
			onPage(desk, asked, side) as Near,
		);
	else if (isCorner(side)) near = onPage(desk, { page: true }, side) as Near;
	else {
		if (!self) return "Say a `block` or a `mark` in `near`.";
		const now = await desk.measure({ blocks, around: [self] });
		const [own] = now.get(self)?.solids ?? [];
		if (!own) return "Say `near` what.";
		near = { block: now.at(own.y + own.h / 2), page: true };
	}
	if (typeof near === "string") return near;
	if (!near.block) return "Say a `block` or a `mark` in `near`.";
	if (given.x !== undefined || given.y !== undefined || given.align)
		return "`near` says where it is: leave `x`, `y` and `align` out.";
	if (given.place === "line")
		return "What is `near` something lies over the text: its `place` is `free`.";
	// One on a line of its own leaves that line: the rest moves up.
	const rest = blocks.filter(({ id }) => id !== self);
	const layout = await desk.measure({ blocks: rest, around: [near.block] });
	// Beside something that lies over the text itself: that is a place as well.
	const lying = layout.get(near.block);
	const boxes = lying?.floats
		? [...lying.parts.map(({ box }) => box), ...lying.solids]
		: [];
	if (lying?.floats && !boxes.length) return `${near.block} is not to be seen.`;
	const it = boxes.length ? around(boxes) : undefined;
	if (it && near.page) near = { block: layout.at(it.y + it.h / 2), page: true };
	const found =
		it && !near.page
			? { block: "", lines: [it], box: it, from: 0, to: 0 }
			: layout.find(near);
	if (typeof found === "string") return found;
	const other = await desk.measure({
		blocks: rest,
		around: [near.block],
		width: otherWidth(layout),
	});
	const lineOf = (each: PageLayout, id: string) =>
		-(keptBeside(blocks, each, id, 0, self)?.y ?? 0);
	const fitOf = (w: number) =>
		layout.fit({ w, h: w / (size.ratio ?? 1) }, found, {
			side,
			also,
			elsewhere: {
				layout: other,
				at: (it, id) => ({
					...it,
					y: it.y - lineOf(layout, id) + lineOf(other, id),
				}),
			},
			...(self && { except: [self] }),
		});
	// Smaller only where it stands much better for it.
	const box = smaller.reduce((best, w, i) => {
		const next = fitOf(w);
		return next.cost + 6 * (i + 1) < best.cost ? next : best;
	}, fitOf(size.w));
	const middle = box.y + box.h / 2;
	const kept = keptBeside(blocks, layout, box.block, middle, self);
	if (!kept) return `There is no block ${near.block} here.`;
	const at = blocks.findIndex(({ id }) => id === self);
	const isThere = at >= 0 && (blocks[at - 1]?.id ?? null) === kept.after;
	const x = Math.round((box.x + box.w / 2) * 10) / 10;
	return {
		...(!isThere && { after: kept.after }),
		box,
		fitted: {
			...fitted(layout, near, found, box),
			...(self && box.w < size.w && { was: size.w }),
		},
		look: {
			place: "free",
			x,
			y: kept.y,
			...(box.w < size.w && { width: Math.round(box.w * 10) / 10 }),
		},
	};
}

/** So many blocks may lie between the first and the last a drawing has to do with. */
const APART = 80;

interface Drawn {
	edits: Edit[];
	/** By block, those in it to tell of. */
	parts: Record<string, string[]>;
	names?: Record<string, string>;
	fits: Fitted[];
}
/** Something that was put beside these words. */
export interface Fitted {
	fit: Fit;
	near: string;
	block: string;
	/** Where that block begins: another layout may count from another one. */
	top: number;
	target: Box;
	/** Which one, and what is in it and beside it: one counts wrong easily. */
	cell?: string;
	page?: boolean;
	/** What is in the corner of the page that was asked for, and where it is now. */
	corner?: string;
	/** One that was there already, and how wide it was: it had to be smaller. */
	was?: number;
}
function fitted(
	layout: PageLayout,
	near: Near,
	{ block, from, to, box: target }: Found,
	fit: Fit,
): Fitted {
	const placed = layout.get(block);
	const said = placed?.text.slice(from, to).trim();
	return {
		fit,
		near: said ?? "",
		block,
		top: placed?.box.y ?? 0,
		target,
		...(near.cell &&
			!near.text && { cell: cellSaid(near.cell, placed, target) }),
		...(near.page && { page: true }),
		...(fit.corner && { corner: cornerSaid(layout, fit, fit.corner) }),
	};
}
/** `B4 (row “Sunday”, column “What”, empty)`. */
function cellSaid(name: string, table: PlacedBlock | undefined, area: Box) {
	const cells = table?.cells ?? [];
	const words = (cell?: PlacedCell) =>
		cell ? short(table?.text.slice(cell.from, cell.to).trim() ?? "") : "";
	const [cell, more] = cells.filter(
		({ box: { x, y, w, h } }) =>
			x + w / 2 > area.x &&
			x + w / 2 < area.x + area.w &&
			y + h / 2 > area.y &&
			y + h / 2 < area.y + area.h,
	);
	// A whole row or column was said by its name, and that is all there is.
	if (!cell || more) return name;
	const row = words(cells.find((it) => it.row === cell.row && !it.col));
	const column = words(cells.find((it) => it.col === cell.col && !it.row));
	const own = words(cell);
	const about = [
		cell.col > 0 && row && `row “${row}”`,
		cell.row > 0 && column && `column “${column}”`,
		own ? `“${own}” is written there` : "empty",
	].filter(Boolean);
	return `${name} (${about.join(", ")})`;
}
/** Another place than was asked for is the best there is, and is told as that. */
function cornerSaid(layout: PageLayout, fit: Fit, corner: Box) {
	const [there] = layout.covers(corner);
	const block = there && layout.get(there.block);
	const boxes = (block?.letters ?? []).flatMap((it) => it ?? []);
	const words = block?.text.trim();
	const inCorner = words
		? `“${short(words)}” is`
		: there
			? "something else is"
			: "on a screen of another width words are";
	const it = boxes.length ? around(boxes) : corner;
	const where =
		fit.x >= it.x + it.w - 1
			? "right of"
			: fit.x + fit.w <= it.x + 1
				? "left of"
				: fit.y >= it.y + it.h - 1
					? "below"
					: "beside";
	return `${inCorner} in the ${fit.missed} corner of the page, so it was put ${where} that, the nearest free place`;
}
/** It is said once and not tried again: there is no better place. */
const MISSED = "NOT";
const short = (text: string) => {
	const all = text.replace(/\s+/g, " ");
	return all.length > 24 ? `${all.slice(0, 24)}…` : all;
};
/** "right of “Friday”", for one that cannot look whether it is there. */
function fitOf(
	layout: PageLayout,
	box: Box,
	fits: readonly Fitted[],
): Fitted | undefined {
	const off = ({ fit, block, top }: Fitted) =>
		Math.hypot(
			fit.x + fit.w / 2 - box.x - box.w / 2,
			fit.y +
				fit.h / 2 +
				(layout.get(block)?.box.y ?? top) -
				top -
				box.y -
				box.h / 2,
		);
	const [at] = [...fits].sort((a, b) => off(a) - off(b));
	return at && off(at) <= 3 ? at : undefined;
}
function whereOf({
	fit,
	near,
	target,
	cell,
	page,
	corner,
	was,
}: Fitted): string {
	const quote = near ? `“${short(near)}”` : "it";
	const missed = fit.missed
		? `; ${MISSED} \`${fit.missed}\` as asked: there is no room, tell the user`
		: "";
	// Where on the page, for "the right" of a short line is not that of the page.
	const across = `, x ${Math.round(fit.x)}–${Math.round(fit.x + fit.w)} of 100${
		was
			? `, made smaller to fit, from ${Math.round(was)} to ${Math.round(fit.w)} wide: tell the user`
			: ""
	}`;
	if (cell) return `in the cell ${cell}${across}${missed}`;
	if (corner)
		return `${corner}${across}. It is done: say in one sentence where it is and why, without excuses. Only if the user wants it over the words all the same, \`move\` it there, or a sticker with \`x\` and \`y\``;
	if (page)
		return `on the page${fit.side === "in" ? "" : `, ${fit.side}`}, at the height of ${quote}${across}${missed}`;
	const far = Math.max(
		target.y - fit.y - fit.h,
		fit.y - target.y - target.h,
		0,
	);
	const isBeside = fit.side === "right" || fit.side === "left";
	const where = isBeside
		? `${fit.side} of`
		: fit.side.includes(" ")
			? `at the ${fit.side} corner of`
			: fit.side === "center"
				? "in the middle of"
				: fit.side;
	return `${where} ${quote}${far > 8 && !missed ? ", some lines away, where there is room" : ""}${across}${missed}`;
}

/** Has a plugin's tool put things on the page; text: what is wrong. */
export async function drawOn(
	desk: Desk,
	{ type, tool }: { type: string; tool: PageTool },
	said: Record<string, unknown>,
	signal: AbortSignal,
): Promise<string | Drawn> {
	const { measure } = desk;
	if (!measure) return "There is no page here to draw on.";
	const schema: ToolSchema = { type: "object", properties: tool.fields };
	const args = withoutMarks(desk, schema, said);
	if (typeof args === "string") return args;
	const blocks = desk.blocks();
	const mine = blocks.filter((block) => block.type === type);
	const wanted = tool.around(args, mine);
	const places = wanted.map((id) => blocks.findIndex((it) => it.id === id));
	const missing = wanted.find((_, i) => places[i] < 0);
	if (missing) return `There is no block ${missing} here.`;
	const [first, last] = [Math.min(...places), Math.max(...places)];
	if (last - first > APART)
		return "These places are too far apart on the page. Draw those that are near each other in one call.";
	// All between them, or the way from one to the other would be too short.
	const around = places.length
		? blocks.slice(first, last + 1).map(({ id }) => id)
		: [];
	const layout = await measure({ blocks, around });
	const width = otherWidth(layout);
	const other = await measure({ blocks, around, width });
	signal.throwIfAborted();
	const unscaled = (each: PageLayout) => (each.width * 16) / each.size;
	const lineOf = (each: PageLayout, id: string) =>
		-(keptBeside(blocks, each, id, 0)?.y ?? 0);
	/** The words of a page, from the line of a block on. */
	const wordsAt = (each: PageLayout, kept?: string) => {
		const own = kept === undefined ? undefined : each.get(kept);
		const isFirst = kept === blocks[0]?.id;
		const at = own ? each.blocks.indexOf(own) + (isFirst ? 1 : 0) : 0;
		const line = !own ? 0 : own.floats ? own.line : lineOf(each, own.id);
		return new LayoutWords(each, at, line);
	};
	const inPixels = (box: Box, line = 0): Box => {
		const px = unscaled(layout) / 100;
		return {
			x: box.x * px,
			y: (box.y - line) * px,
			w: box.w * px,
			h: box.h * px,
		};
	};
	const wordLine = (kept: string) => {
		const own = layout.get(kept);
		return own?.floats ? own.line : lineOf(layout, kept);
	};
	const [here, there] = [wordsAt(layout), wordsAt(other)];
	/** Where a box beside these words is on the other page. */
	const elsewhere = (target: Found) => {
		const at =
			target.block && target.to > target.from
				? here.of(target.block, target.from, target.to)
				: here.at(inPixels(target.box));
		const rows = there.rows(at);
		const unit = 100 / unscaled(other);
		return (box: Box): Box => {
			const own = inPixels(box);
			const [{ sx, sy, dx, dy }] = follow(at, rows, own, there.width);
			return {
				x: (own.x * sx + dx) * unit,
				y: (own.y * sy + dy) * unit,
				w: own.w * sx * unit,
				h: own.h * sy * unit,
			};
		};
	};
	const find = (near: Near | Box): Found | string =>
		"block" in near
			? layout.find(near)
			: { block: "", lines: [near], box: near, from: 0, to: 0 };
	const fits: Fitted[] = [];
	const made = tool.run(
		args,
		{
			layout,
			width: unscaled(layout),
			line: (block) => lineOf(layout, block),
			at: (y) => layout.at(y),
			words(kept, near) {
				const words = wordsAt(layout, kept);
				const found = find(near);
				// Nothing is written there: at the words next to it.
				if (typeof found !== "string" && found.block && found.from === found.to)
					return words.at(inPixels(found.box, wordLine(kept)));
				if (typeof found === "string" || !found.block) {
					return "block" in near
						? { width: unscaled(layout) }
						: words.at(inPixels(near, wordLine(kept)));
				}
				return words.of(found.block, found.from, found.to);
			},
			place(size, near, more = {}) {
				const found = find(near);
				if (typeof found === "string") return found;
				const fit = layout.fit(size, found, {
					...more,
					elsewhere: { layout: other, at: elsewhere(found) },
				});
				if ("block" in near) fits.push(fitted(layout, near, found, fit));
				return fit;
			},
		},
		mine,
	);
	if (typeof made === "string") return made;
	const parts: Record<string, string[]> = {};
	const edits: Edit[] = [];
	for (const { beside, props, parts: told } of made.added ?? []) {
		const kept = keptBeside(blocks, layout, beside, 0);
		if (!kept) return `There is no block ${beside} here.`;
		const id = newId();
		parts[id] = told;
		edits.push({
			do: "insert",
			after: kept.after,
			markdown: "",
			blocks: [{ id, type, props }],
		});
	}
	for (const { block, props, beside, parts: told } of made.changed ?? []) {
		if (props) parts[block] = told;
		const kept = beside && keptBeside(blocks, layout, beside, 0, block);
		if (kept) edits.push({ do: "move", move: [block], after: kept.after });
		edits.push(
			props ? { do: "props", block, props } : { do: "delete", delete: [block] },
		);
	}
	return { edits, parts, fits, names: made.names };
}

interface Became {
	/** What cannot be read or seen any more. */
	covers?: Covered[];
	outside_of_the_text?: true;
	on_a_phone?: { covers: Covered[] };
	on_a_computer?: { covers: Covered[] };
}

/** How something that lies over the text stands: nothing to tell is good. */
function standing(
	layout: PageLayout,
	id: string,
	part?: string,
	/** What it was asked to be on. */
	on?: string,
): Became {
	const block = layout.get(id);
	const own = (block?.parts ?? []).filter(
		(it) => part === undefined || it.id === part,
	);
	const boxes = own.length ? own.map(({ box }) => box) : (block?.solids ?? []);
	const solid = own.length
		? own.filter(({ open }) => open === undefined).map(({ box }) => box)
		: boxes;
	const covers = solid
		.flatMap((box) => layout.covers(box, [id]))
		.filter(
			({ block }, i, all) => all.findIndex((it) => it.block === block) === i,
		)
		// Its own parts lie on one another as they were meant to.
		.filter(
			({ block }) =>
				block !== on && !layout.get(id)?.parts.some((it) => it.id === block),
		);
	return {
		...(covers.length && { covers }),
		...(boxes.some(layout.isOutside) && { outside_of_the_text: true }),
	};
}

/** Adds to what a tool says how these blocks stand on the page now. */
export async function whatBecame<R extends { text: string; wrong?: boolean }>(
	desk: Desk,
	put: R,
	ids: readonly string[],
	signal: AbortSignal,
	/** Of a block: each of these in it is told of on its own. */
	{ parts = {}, names = {}, fits = [] }: Partial<Omit<Drawn, "edits">> = {},
): Promise<R> {
	const { measure } = desk;
	if (!measure || put.wrong || !ids.length) return put;
	const blocks = desk.blocks();
	const here = await measure({ blocks, around: ids });
	const other = await measure({ blocks, around: ids, width: otherWidth(here) });
	signal.throwIfAborted();
	const page: Record<string, Became | string> = {};
	let isCell = false;
	for (const id of ids)
		for (const part of parts[id]?.length ? parts[id] : [undefined]) {
			const { parts: own = [], solids = [] } = here.get(id) ?? {};
			const boxes = own.length
				? own
						.filter((it) => part === undefined || it.id === part)
						.map(({ box }) => box)
				: solids;
			const at = boxes.length ? fitOf(here, around(boxes), fits) : undefined;
			// In the middle of a picture was asked for: that is no news.
			const on =
				at?.fit.side === "center" && here.get(at.block)?.solids.length
					? at.block
					: undefined;
			const now: Became = standing(here, id, part, on);
			const { covers } = standing(other, id, part, on);
			if (covers)
				now[isPhone(here) ? "on_a_computer" : "on_a_phone"] = { covers };
			const where = at && whereOf(at);
			isCell ||= Boolean(at?.cell);
			page[part ?? id] = Object.keys(now).length
				? { ...(where && { at: where }), ...now }
				: [where, "nothing is covered"].filter(Boolean).join("; ");
		}
	const isBad = Object.values(page).some((it) => typeof it === "object");
	const isMissed = JSON.stringify(page).includes(MISSED);
	return {
		...put,
		text: JSON.stringify({
			...JSON.parse(put.text),
			...(Object.keys(names).length && { ids: names }),
			page,
			...(!isBad &&
				!isMissed && {
					note: isCell
						? "No need to look again, if that is the cell that was meant. If not, move it."
						: "It is in its place: no need to look again.",
				}),
			...(isBad && {
				note: "If one has to read what is covered: what is `near` something is at the best place there already, so make it smaller or put it near other words, once. Put anything else elsewhere. Or leave it and tell the user.",
			}),
		}),
	};
}

export async function pageMap(
	desk: Desk,
	ids: readonly string[],
	phone = false,
): Promise<string | null> {
	const blocks = desk.blocks();
	if (!desk.measure || !blocks.some(({ id }) => ids.includes(id))) return null;
	const layout = await desk.measure({
		blocks,
		around: ids,
		...(phone && { width: PHONE }),
	});
	return `The text is 100 wide. x goes from its left edge, y down from the top of the first block here.\n${layout.map()}`;
}
