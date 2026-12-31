/**
 * What the assistant draws over the text: it says what, and beside which words;
 * the page (`PageTool` of the editor, by its shape) says where there is room.
 */
import { inked } from "../core/edit";
import { type Lookup, lineShape, lookupIn, sampleLine } from "../core/geometry";
import {
	type BoardColor,
	type BoardElement,
	type BoxElement,
	isTextual,
	type LineElement,
	newId,
	type ShapeKind,
	type Side as SideNumber,
	type TextualElement,
} from "../core/model";
import { pictureOf } from "../core/picture";
import { packPoints, thinPoints } from "../core/points";
import { fitText, LINE_HEIGHT, layoutText, wrapText } from "../core/text";
import {
	type AtWords,
	atOf,
	type InkAt,
	type InkProps,
	inkSaid,
	itemsOf,
	packItem,
	placed,
	readInk,
	readItem,
} from "./data";

/* ------------------------- the page, by its shape ------------------------- */

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}
const WHERE = [
	"right",
	"left",
	"above",
	"below",
	"top right",
	"top left",
	"bottom right",
	"bottom left",
	"center",
] as const;
export type Side = (typeof WHERE)[number];
export interface Near {
	block: string;
	text?: string;
	nth?: number;
	cell?: string;
	page?: boolean;
}
export interface Placed {
	id: string;
	line: number;
	floats: boolean;
	parts: readonly { id: string; box: Box }[];
	solids?: readonly Box[];
}
export interface DrawPage {
	layout: {
		readonly blocks: readonly Placed[];
		get(id: string): Placed | undefined;
		// biome-ignore lint/suspicious/noExplicitAny: a block as the editor has it
		linesOf(block: any): Box[];
		find(near: Near): { lines: Box[]; box: Box } | string;
	};
	width: number;
	place(
		size: { w: number; h: number },
		near: Near | Box,
		more?: {
			side?: Side;
			except?: readonly string[];
			also?: readonly Box[];
			anchor?: string;
			exact?: boolean;
		},
	): (Box & { block: string; cost: number }) | string;
	at(y: number): string;
	line(block: string): number;
	words(kept: string, near: Near | Box): AtWords;
}
export interface Mine {
	id: string;
	props: InkProps;
}
export interface Made {
	added?: { beside: string; props: InkProps; parts: string[] }[];
	changed?: {
		block: string;
		props: InkProps | null;
		beside?: string;
		parts: string[];
	}[];
	names?: Record<string, string>;
}

/* ------------------------------ the arguments ----------------------------- */

const SHAPES: Record<string, ShapeKind> = {
	rectangle: "rounded",
	ellipse: "ellipse",
	diamond: "diamond",
	triangle: "triangle",
	star: "star",
	heart: "heart",
	bubble: "bubble",
	cloud: "cloud",
};
/** The name of the skill that tells how a picture is drawn well. */
const SKILL = "fine-drawing";
const KINDS = [
	"note",
	"text",
	"arrow",
	"line",
	...Object.keys(SHAPES),
	"doodle",
];

/** Of a line or a pen, and of what is filled: the paper of a note, a shape. */
const COLORS: Record<string, [line: BoardColor, fill: BoardColor]> = {
	black: ["auto", "#e7e7ea"],
	gray: ["#8e8e93", "#e7e7ea"],
	red: ["#ff3b30", "#ffd9d6"],
	orange: ["#ff9500", "#ffd0a3"],
	yellow: ["#ffcc00", "#ffe27a"],
	green: ["#34c759", "#c5eeb0"],
	blue: ["#007aff", "#b9e0ff"],
	purple: ["#af52de", "#dccbff"],
	pink: ["#ff2d55", "#ffc4d6"],
};

/** Words of a block, or something drawn. */
interface Place extends Partial<Near> {
	item?: string;
}
interface Item {
	what: string;
	name?: string;
	text?: string;
	color?: string;
	near?: Place;
	side?: Side;
	width?: number;
	from?: Place;
	to?: Place;
	svg?: string;
	plain?: boolean;
}
interface Change {
	item: string;
	near?: Place;
	side?: Side;
	move?: { x?: number; y?: number };
	text?: string;
	color?: string;
	width?: number;
	remove?: boolean;
	svg?: string;
	plain?: boolean;
}

export type Schema = {
	type: "object" | "array" | "string" | "integer" | "number" | "boolean";
	description?: string;
	properties?: Record<string, Schema>;
	required?: string[];
	additionalProperties?: false;
	items?: Schema;
	enum?: string[];
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	maxItems?: number;
	minimum?: number;
	maximum?: number;
};
const text = (maxLength: number, description?: string): Schema => ({
	type: "string",
	maxLength,
	...(description && { description }),
});
const place = (description: string): Schema => ({
	type: "object",
	description,
	properties: {
		block: text(128, "Its id."),
		text: text(500, "As one sees them, without Markdown."),
		nth: {
			type: "integer",
			minimum: 1,
			description: "Which one, where they are there more than once.",
		},
		cell: text(
			20,
			"Into this cell of a table, also an empty one: `B2`; a column `B`, a row `2`. The header is row 1.",
		),
		page: {
			type: "boolean",
			description:
				"The whole width of the page at the height of `block`, in place of its words: with `side` `left` it is at the left edge, with `top right` in that corner. Also for “on the right” or “at the edge” where no words are named that it is to be beside. A corner is always that of the whole note, its beginning or end, and needs no `block` or `mark`; where words are in it, such as a heading, it is put beside them for you, and you are told.",
		},
		item: text(
			128,
			"In place of a block: something drawn, by its `name` in this call or its id from reading.",
		),
	},
	additionalProperties: false,
});
const SVG = text(
	16_000,
	`Of a \`doodle\`: all of the picture as SVG in a square of 100 by 100, as the skill \`${SKILL}\` tells: a finished illustration of 40 to 90 filled shapes (\`<path>\`, \`<ellipse>\`, \`<g>\`, \`<use>\`, \`transform\`), with shadow, light and detail.`,
);
const PLAIN: Schema = {
	type: "boolean",
	description:
		"Of a `doodle`: it is meant to be simple, such as a check mark, an icon or a line drawing that the user asked for.",
};
const SHARED: Record<string, Schema> = {
	near: place(
		'Beside which words, such as `{"block":"b1","text":"Friday"}`; without `text` beside the whole block. Where there is room is found for you.',
	),
	side: {
		type: "string",
		enum: [...WHERE],
		description:
			"Of `near`. `top right` and the like: at that corner of it, such as of a whole table, which is `near` without `text`; `center`: in the middle of it, such as on a picture. The right of a short line is where its words end: for the right or left of the page itself say `page` in `near`. Without it: where there is most room.",
	},
	text: text(
		1000,
		"What it says. Of a `doodle`, which does not show it: what it is a picture of.",
	),
	color: {
		type: "string",
		enum: Object.keys(COLORS),
	},
	width: {
		type: "number",
		minimum: 3,
		maximum: 100,
		description:
			"In percent of the text, only where a size was asked for. Without it: as large as there is room for.",
	},
};

/* --------------------------------- making -------------------------------- */

class Wrong extends Error {}
const wrong = (words: string): never => {
	throw new Wrong(words);
};
const said = <T>(run: () => T): T | string => {
	try {
		return run();
	} catch (error) {
		if (error instanceof Wrong) return error.message;
		throw error;
	}
};

const PAD = 26;
const INK = 8;
/** So large is a picture at least, in pixels. */
const SMALL = 40;
/** With less of either it is a stick drawing, which nobody asks for. */
const FEW = { parts: 20, tones: 7 };
/** For an arrow between two things, in percent of the width of the text. */
const ROOM = 7;

/** As high as its words need, but not less than `least`. */
function highEnough(words: string, size: number, width: number, least: number) {
	const lines = wrapText(words, size, Math.max(size, width)).length;
	return Math.max(least, lines * size * LINE_HEIGHT + PAD);
}

/** A short one is a slip with one line; with more words it is rather a square. */
function noteWidth(words: string) {
	const { w, h } = fitText({
		id: "",
		type: "text" as const,
		x: 0,
		y: 0,
		w: 1,
		h: 1,
		text: words,
		fontSize: 15,
	});
	return w <= 110
		? Math.max(64, w / 0.8 + 6)
		: Math.min(200, Math.max(120, Math.sqrt(w * h * 1.7) + 40));
}

/** What it is, at 0, 0 and in pixels. `width`: undefined for the usual one. */
function drawn(item: Item, width?: number): BoxElement[] {
	const { what, text: words = "", color } = item;
	const box = { id: newId(), x: 0, y: 0 };
	const [line, fill] = COLORS[color ?? "black"];
	if (what === "note") {
		if (!words.trim()) wrong("A note needs its `text`.");
		const w = width ?? noteWidth(words);
		return [
			{
				...box,
				type: "sticky",
				w,
				h: highEnough(words, 15, w * 0.8, 44),
				text: words,
				fontSize: 15,
				fill: COLORS[color ?? "yellow"][1],
			},
		];
	}
	if (what === "text") {
		if (!words.trim()) wrong("Give the `text` to write.");
		const el = fitText({
			...box,
			type: "text" as const,
			w: 1,
			h: 1,
			text: words,
			fontSize: 16,
			...(color && line !== "auto" && { textColor: line }),
		});
		const most = width ?? 200;
		return [el.w <= most ? el : fitText({ ...el, wrap: true, w: most })];
	}
	if (what === "doodle") return doodle(item, line, width ?? 90);
	const kind = SHAPES[what] ?? wrong(`There is no \`what\` ${what}.`);
	const flat = kind === "rounded" || kind === "bubble" || kind === "cloud";
	const w =
		width ??
		(words
			? Math.max(100, noteWidth(words) * (flat ? 1 : 1.3))
			: flat
				? 90
				: 70);
	return [
		{
			...box,
			type: "shape",
			kind,
			w,
			h: words
				? highEnough(
						words,
						15,
						w * (flat ? 0.8 : 0.5),
						flat ? 48 : kind === "ellipse" ? w * 0.6 : w * 0.8,
					)
				: flat
					? w * 0.6
					: w,
			text: words,
			fontSize: 15,
			fill: color && color !== "black" ? fill : "none",
			stroke: line,
			strokeWidth: 2,
		},
	];
}

/**
 * What was not given a width can also be smaller, or flatter, where there is
 * little room beside the words; `less`: how much worse that is.
 */
function sizesOf(item: Item, width?: number) {
	const usual = drawn(item, width);
	const all = [{ els: usual, less: 0 }];
	const { w, h } = boundsOf(usual);
	// Where it is counts for more than how large, but a size that was asked for
	// is only given up for a place that was asked for as well.
	const more = width ? 14 : 0;
	const isPlaced = item.side !== undefined || item.near?.cell !== undefined;
	if (width && !isPlaced) return all;
	if (item.what === "note") {
		if (!width) all.push({ els: drawn(item, Math.min(300, w * 1.6)), less: 6 });
		// Higher and narrower, with its words on more lines.
		if (isPlaced && w > 90)
			all.push({ els: drawn(item, Math.max(64, w * 0.6)), less: 8 + more });
	} else if (!item.text || item.what === "doodle") {
		// Of a picture the width that is said is that of its longer side.
		const own = item.what === "doodle" ? Math.max(w, h) : w;
		all.push({ els: drawn(item, own * 0.75), less: 5 + more });
		all.push({ els: drawn(item, own * 0.55), less: 11 + more });
		if (isPlaced) all.push({ els: drawn(item, own * 0.4), less: 16 + more });
	}
	return all;
}

/** A picture as strokes of the pen that belong together. `width`: in pixels. */
function doodle({ svg, plain }: Item, color: BoardColor, width: number) {
	if (!svg?.trim())
		return wrong(
			"A `doodle` needs its `svg`: shapes of SVG in a square of 100 by 100.",
		);
	const lines = Object.fromEntries(
		Object.entries(COLORS).map(([name, [line]]) => [name, line]),
	);
	const strokes = pictureOf(svg, color, lines);
	if (typeof strokes === "string") return wrong(strokes);
	const tones = new Set(
		strokes.flatMap(({ color, fill = "none" }) => [color, fill]),
	);
	tones.delete("none");
	if (!plain && (strokes.length < FEW.parts || tones.size < FEW.tones))
		return wrong(
			`This is too plain: ${strokes.length} shapes in ${tones.size} tones, where a finished picture has 40 to 90 in 8 to 16. Load the skill \`${SKILL}\` if you have not, then draw it anew: each part with a shadow, a light and its pattern. Only if the user wants it simple, or it is a mark or an icon, send it with \`plain\`: true.`,
		);
	const all = strokes.flatMap(({ points }) => points);
	const left = Math.min(...all.map(({ x }) => x));
	const top = Math.min(...all.map(({ y }) => y));
	const size = Math.max(
		Math.max(...all.map(({ x }) => x)) - left,
		Math.max(...all.map(({ y }) => y)) - top,
		1,
	);
	// Smaller than that nobody sees what it is.
	const by = Math.max(width, SMALL) / size;
	const group = newId();
	return strokes.map(({ points, color, fill, width }): BoxElement => {
		const own = thinPoints(
			points.map(({ x, y }) => ({
				x: (x - left) * by * INK,
				y: (y - top) * by * INK,
				p: 0.5,
			})),
			1,
			24,
		);
		const x = Math.min(...own.map((p) => p.x));
		const y = Math.min(...own.map((p) => p.y));
		const w = Math.max(...own.map((p) => p.x)) - x;
		const h = Math.max(...own.map((p) => p.y)) - y;
		const [nw, nh] = [w, h].map((it) => Math.max(it / INK, 0.1) * INK);
		return {
			type: "ink",
			id: newId(),
			group,
			tool: "pen",
			color,
			...(fill && { fill }),
			// A pen that is not pressed hard draws thinner than its size.
			size: Math.min(6, Math.max(0.8, width * by)) * INK * 1.18,
			x: x / INK,
			y: y / INK,
			w: nw / INK,
			h: nh / INK,
			nw,
			nh,
			points: packPoints(own.map((p) => ({ ...p, x: p.x - x, y: p.y - y }))),
		};
	});
}

const boundsOf = (els: readonly Box[]): Box => {
	const x = Math.min(...els.map((el) => el.x));
	const y = Math.min(...els.map((el) => el.y));
	return {
		x,
		y,
		w: Math.max(...els.map((el) => el.x + el.w)) - x,
		h: Math.max(...els.map((el) => el.y + el.h)) - y,
	};
};
const moved = (el: BoxElement, dx: number, dy: number): BoxElement => ({
	...el,
	x: el.x + dx,
	y: el.y + dy,
});

/** Something that is there: words, or something drawn. */
interface Target {
	box: Box;
	lines: Box[];
	/** In the drawing that is made now: the line goes on with it. */
	id?: string;
	/** What the new drawing is kept beside. */
	block: string;
	/** Which words it is at, or itself, for the nearest ones. */
	near: Near | Box;
}

const SIDES: readonly SideNumber[] = [0, 1, 2, 3];
const OUT = [
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0],
] as const;

/** From one to the other, over as few words as possible. All in pixels. */
function connect(
	from: Target,
	to: Target,
	{ what, color }: Item,
	lookup: Lookup,
	words: readonly Box[],
): LineElement {
	const id = newId();
	const ends = (target: Target) => {
		const of = (box: Box, side: SideNumber, more: number) => {
			const [dx, dy] = OUT[side];
			return {
				...(target.id && { to: target.id }),
				side,
				x: box.x + box.w / 2 + dx * (box.w / 2 + 4),
				y: box.y + box.h / 2 + dy * (box.h / 2 + 4),
				dx,
				dy,
				more,
			};
		};
		return target.lines.flatMap((box) => {
			const own = SIDES.map((side) => of(box, side, 0));
			if (target.id) return own;
			// With others all around, to the end of their line: not over those.
			const y = box.y + box.h / 2;
			const row = words.find(
				(it) =>
					it.x <= box.x + 1 &&
					it.x + it.w >= box.x + box.w - 1 &&
					it.y < y &&
					it.y + it.h > y,
			);
			return row ? [...own, of(row, 1, 30), of(row, 3, 30)] : own;
		});
	};
	let best: LineElement | undefined;
	let least = Number.POSITIVE_INFINITY;
	for (const { dx, dy, more, ...a } of ends(from))
		for (const { dx: ex, dy: ey, more: worse, ...b } of ends(to))
			for (const route of ["straight", "curved"] as const) {
				const line: LineElement = {
					id,
					type: "line",
					a,
					b,
					route,
					color: COLORS[color ?? "red"][0],
					strokeWidth: 2.5,
					...(what === "arrow" && { arrowEnd: true }),
				};
				const points = sampleLine(lineShape(line, lookup), 32);
				const [first, second] = points;
				const [last, before] = [points[32], points[31]];
				let cost = more + worse;
				for (let i = 1; i < points.length; i++)
					cost += Math.hypot(
						points[i].x - points[i - 1].x,
						points[i].y - points[i - 1].y,
					);
				// It leaves the one, and comes to the other, from outside.
				if ((second.x - first.x) * dx + (second.y - first.y) * dy < 0)
					cost += 400;
				if ((before.x - last.x) * ex + (before.y - last.y) * ey < 0)
					cost += 400;
				if (route === "curved") cost += 12;
				// Along the edge of words it is not plain which ones are meant.
				const slope =
					((before.x - last.x) * ex + (before.y - last.y) * ey) /
					(Math.hypot(before.x - last.x, before.y - last.y) || 1);
				cost += 50 * (1 - slope);
				points.forEach(({ x, y }, i) => {
					const isOver = words.some(
						(box) =>
							x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h,
					);
					// What is under its tip looks as if it were meant.
					if (isOver) cost += i > 20 ? 30 : 14;
				});
				if (cost >= least) continue;
				least = cost;
				best = line;
			}
	return best as LineElement;
}

/* ---------------------------------- tools --------------------------------- */

const own = (args: Record<string, unknown>, name: string) =>
	(Array.isArray(args[name]) ? args[name] : []) as never[];
/** The block of something drawn, by its id. */
const holderOf = (mine: readonly Mine[], id: string) =>
	mine.find(({ props }) => readInk(props).elements.some((el) => el.id === id));
const blocksIn = (
	places: (Place | undefined)[],
	mine: readonly Mine[],
	names: Names,
) => [
	...new Set(
		places.flatMap((at) => {
			if (at?.block) return at.block;
			if (!at?.item) return [];
			const id = names.idOf(at.item, mine);
			return (mine.find((it) => it.id === id) ?? holderOf(mine, id))?.id ?? [];
		}),
	),
];

/** What the places mean, in percent of the width of the text. */
class Places {
	/** Made in this call, by its name. */
	readonly made = new Map<string, Target>();

	constructor(
		readonly page: DrawPage,
		readonly mine: readonly Mine[],
		readonly names: Names,
	) {}

	of(at: Place): Target {
		if (at.item) {
			const made = this.made.get(at.item);
			if (made) return made;
			const id = this.names.idOf(at.item, this.mine);
			const whole = this.mine.find((it) => it.id === id);
			const holder = whole ?? holderOf(this.mine, id);
			const part = holder && this.part(holder.id, whole ? undefined : id);
			if (!holder || !part)
				return wrong(
					`There is nothing drawn that is called ${at.item}. What this call makes is named before it is used; what is there has its id from reading.`,
				);
			return { box: part, lines: [part], block: holder.id, near: part };
		}
		if (!at.block)
			return wrong("Say a `block`, or an `item` that is drawn, in a place.");
		const block = this.page.layout.get(at.block);
		if (block?.floats) {
			// Beside something drawn, or a sticker: that is a place as well.
			const boxes = [
				...block.parts.map(({ box }) => box),
				...(block.solids ?? []),
			];
			if (!boxes.length) return wrong(`${at.block} is not to be seen.`);
			const part = boundsOf(boxes);
			if (at.page)
				return this.of({
					block: this.page.at(part.y + part.h / 2),
					page: true,
				});
			return { box: part, lines: [part], block: at.block, near: part };
		}
		const found = this.page.layout.find({ ...at, block: at.block });
		if (typeof found === "string") return wrong(found);
		return {
			box: found.box,
			lines: found.lines,
			block: at.block,
			near: at as Near,
		};
	}

	/** Without an id: of all that is in it. */
	part(block: string, id?: string): Box | undefined {
		const parts = this.page.layout.get(block)?.parts ?? [];
		const boxes = parts.filter((it) => !id || it.id === id);
		return boxes.length ? boundsOf(boxes.map(({ box }) => box)) : undefined;
	}

	/** A block with text to keep a drawing beside, for one that lies over it. */
	anchor(block: string): string {
		const { layout } = this.page;
		const at = layout.blocks.findIndex(({ id }) => id === block);
		if (!layout.blocks[at]?.floats) return block;
		const next =
			layout.blocks.slice(at).find(({ floats }) => !floats) ??
			[...layout.blocks.slice(0, at)].reverse().find(({ floats }) => !floats);
		return next?.id ?? wrong("There is no text here to draw beside.");
	}
}

interface Drawing {
	beside: string;
	els: BoardElement[];
	tell: string[];
	about?: string;
	/** By id: at which words it is, of a line for each end. */
	at: Map<string, Near | Box | (Near | Box | null)[]>;
}

function run(
	args: Record<string, unknown>,
	page: DrawPage,
	mine: readonly Mine[],
	names: Names,
): Made {
	const places = new Places(page, mine, names);
	const px = page.width / 100;
	const inPixels = ({ x, y, w, h }: Box) => ({
		x: x * px,
		y: y * px,
		w: w * px,
		h: h * px,
	});
	/** Each is a drawing of its own, unless a line joins them. */
	const drawings: Drawing[] = [];
	const ids: Record<string, string> = {};
	const byElement = new Map<string, Drawing>();
	const also: Box[] = [];
	const items = own(args, "items") as Item[];
	/** What a line goes to needs room for it. */
	const joined = new Set(
		items.flatMap(({ from, to }) => [from?.item, to?.item]),
	);
	for (const item of items) {
		if (item.what === "arrow" || item.what === "line") continue;
		if (!item.near)
			return wrong(
				`Say what the ${item.what} is \`near\`. If the user named no place: \`"near":{"page":true},"side":"bottom right"\`.`,
			);
		const target = places.of(item.near);
		const { near } = target;
		const tries = sizesOf(item, item.width && item.width * px).map(
			({ els, less }) => {
				const { w, h } = boundsOf(els);
				const size = { w: w / px, h: h / px };
				const box = page.place(size, near, { side: item.side, also });
				if (typeof box === "string") return wrong(box);
				return { els, box, cost: box.cost + less };
			},
		);
		const { els, box } = tries.reduce((a, b) => (b.cost < a.cost ? b : a));
		const room = item.name && joined.has(item.name) ? ROOM : 0;
		also.push({
			x: box.x - room,
			y: box.y - room,
			w: box.w + 2 * room,
			h: box.h + 2 * room,
		});
		const put = els.map((el) => moved(el, box.x * px, box.y * px));
		const drawing = {
			beside: box.block,
			els: put as BoardElement[],
			// Of strokes nobody wants to hear one by one.
			tell: item.what === "doodle" ? [] : put.map(({ id }) => id),
			at: new Map(put.map(({ id }) => [id, near])),
			...(item.what === "doodle" && { about: item.text ?? item.name }),
		};
		drawings.push(drawing);
		for (const { id } of put) byElement.set(id, drawing);
		if (item.name) {
			if (places.made.has(item.name))
				return wrong(`Two things here are called ${item.name}.`);
			const isSmall = item.what === "doodle";
			if (!isSmall) ids[item.name] = put[0].id;
			names.keep(item.name, put[0].id, isSmall);
			places.made.set(item.name, {
				box,
				lines: [box],
				block: target.block,
				near,
				...(put.length === 1 && { id: put[0].id }),
			});
		}
	}
	const words = page.layout.blocks
		.filter(({ floats }) => !floats)
		.flatMap((block) => page.layout.linesOf(block))
		.map(inPixels);
	for (const item of items) {
		if (item.what !== "arrow" && item.what !== "line") continue;
		if (!item.from || !item.to)
			return wrong(`An ${item.what} goes \`from\` something \`to\` something.`);
		const [from, to] = [item.from, item.to].map((at) => {
			const target = places.of(at);
			return {
				...target,
				box: inPixels(target.box),
				lines: target.lines.map(inPixels),
			};
		});
		const both = [
			...new Set(
				[from, to].flatMap(({ id }) => (id && byElement.get(id)) || []),
			),
		];
		const drawing: Drawing = both[0] ?? {
			beside: places.anchor(from.block),
			els: [],
			tell: [],
			at: new Map(),
		};
		if (!both.length) drawings.push(drawing);
		for (const other of both.slice(1)) {
			drawing.els.push(...other.els);
			drawing.tell.push(...other.tell);
			drawing.about ??= other.about;
			for (const [id, near] of other.at) drawing.at.set(id, near);
			for (const { id } of other.els) byElement.set(id, drawing);
			drawings.splice(drawings.indexOf(other), 1);
		}
		const line = connect(from, to, item, lookupIn(drawing.els), words);
		drawing.els.push(line);
		drawing.at.set(
			line.id,
			[from, to].map(({ id, near }) => (id ? null : near)),
		);
		if (item.name) wrong("Only what is not a line can be named.");
	}
	return {
		names: ids,
		added: drawings.map(({ beside, els, tell, about, at }) => {
			const top = page.line(beside) * px;
			const words = (near: Near | Box) => page.words(beside, near);
			const atOf = (id: string): InkAt | undefined => {
				const near = at.get(id);
				if (!Array.isArray(near)) return near && words(near);
				const [a, b] = near.map((end) => end && words(end));
				return [a, b];
			};
			return {
				beside,
				parts: tell,
				props: {
					width: Math.round(page.width * 100) / 100,
					...(about && { about }),
					elements: els.map((el) => packItem(placed(el, 1, -top), atOf(el.id))),
				},
			};
		}),
	};
}

/** In another color; what has none stays as it is. */
function recolored(el: BoardElement, name: string): BoardElement {
	const [line, fill] = COLORS[name];
	switch (el.type) {
		case "sticky":
			return { ...el, fill };
		case "shape":
			return { ...el, stroke: line, ...(el.fill !== "none" && { fill }) };
		case "text":
			return { ...el, textColor: line === "auto" ? undefined : line };
		case "image":
			return el;
		case "ink":
			return inked(el, line);
		default:
			return { ...el, color: line };
	}
}

/** With another text, or as wide as this: as high as it has to be then. */
function reworded(el: TextualElement, words: string, width?: number) {
	const next = { ...el, text: words, ...(width && { w: width }) };
	if (next.type === "text")
		return fitText({ ...next, ...(width && { wrap: true }) });
	const w = width ?? (el.type === "sticky" ? noteWidth(words) : el.w);
	const { height } = layoutText({ ...next, w, h: 1e4 });
	const least = el.type === "sticky" ? 44 : Math.min(el.h, w * 0.6);
	return { ...next, w, h: Math.max(least, height + PAD) };
}

/** All of it moved, and larger or smaller by this much. */
function shifted(el: BoardElement, by: number, dx: number, dy: number) {
	const at = ({ x, y }: { x: number; y: number }) => ({
		x: x * by + dx,
		y: y * by + dy,
	});
	if (el.type === "line")
		return {
			...el,
			a: { ...el.a, ...at(el.a) },
			b: { ...el.b, ...at(el.b) },
		};
	const next = { ...el, ...at(el), w: el.w * by, h: el.h * by };
	return isTextual(next) ? { ...next, fontSize: next.fontSize * by } : next;
}

function change(
	args: Record<string, unknown>,
	page: DrawPage,
	mine: readonly Mine[],
	names: Names,
): Made {
	const places = new Places(page, mine, names);
	const also: Box[] = [];
	const next = new Map<
		string,
		{ props: InkProps; beside?: string; tell: string[] }
	>();
	for (const each of own(args, "edits") as Change[]) {
		const { side, move, text: words, color, width, remove, svg, plain } = each;
		let { near } = each;
		const id = meantBy(each, mine, names);
		const drawing = mine.find((it) => it.id === id);
		const holder = drawing ?? holderOf(mine, id);
		if (!holder) {
			const there = mine.flatMap(({ id, props }) =>
				inkSaid(props).map((it) => `[${it.id ?? id}] ${it.text}`),
			);
			return wrong(
				`There is nothing drawn with the id ${id}. ${there.length ? `There are: ${there.slice(0, 20).join("; ").slice(0, 1500)}.` : "Nothing is drawn here."}`,
			);
		}
		const now = next.get(holder.id) ?? { props: holder.props, tell: [] };
		const { elements, width: usual, at: atWords } = readInk(now.props);
		const one = elements.find((it) => it.id === id);
		if (!drawing && !one) return wrong(`${id} is taken away already.`);
		/** Alone in its drawing it can go with that to where it belongs now. */
		const isAll = !one || elements.length === 1;
		const isMeant = (el: { id: string }) => !one || el.id === id;
		const meant = elements.filter(isMeant);
		/** So wide was the text where it was drawn, or moved to last. */
		const own = atWords.get(meant[0]?.id ?? "");
		const wide = own && "width" in own ? own.width : usual;
		/** What stays is as it was, to the letter. */
		const put = (
			make: (el: BoardElement) => BoardElement | null,
			more?: Partial<InkProps>,
			beside = now.beside,
			at?: AtWords,
		) => {
			const { lookup } = readInk(now.props);
			const gone = new Set<string>();
			const all = (itemsOf(now.props) as InkProps["elements"]).flatMap((it) => {
				const el = isMeant(it) && readItem(it);
				if (!el) return [it];
				const made = make(el);
				if (!made) gone.add(it.id);
				return made
					? [packItem(made, (made.type !== "line" && at) || it.at)]
					: [];
			});
			now.props = {
				...now.props,
				...more,
				elements: all.map((it) => {
					// A line that went with it stays where it ended.
					if (it.type !== "line") return it;
					const [a, b] = [it.a, it.b].map((end) => gone.has(end.to ?? ""));
					if (!a && !b) return it;
					const shape = lineShape(it, lookup);
					return { ...it, a: a ? shape.a : it.a, b: b ? shape.b : it.b };
				}),
			};
			now.beside = beside;
			if (one)
				now.tell = [
					...now.tell.filter((it) => it !== id),
					...(gone.size ? [] : [id]),
				];
			next.set(holder.id, now);
		};
		if (remove) {
			put(() => null);
			continue;
		}
		if (move && (near || side))
			return wrong("Say `move`, or where it is to be with `near` and `side`.");
		if (
			one?.type === "line" &&
			(near || side || move || words !== undefined || width)
		)
			return wrong(
				`${id} is a line: it goes with what it is attached to. Its \`color\` can be another, or \`remove\` it.`,
			);
		if (svg !== undefined) {
			const old = elements.filter((el): el is BoxElement => el.type !== "line");
			if (!isAll || !old.length || old.length < elements.length)
				return wrong(
					`\`svg\` is for a \`doodle\`, by the id of its block: ${id} is something else.`,
				);
			const { x, y, w, h } = boundsOf(old);
			const made = drawn({ what: "doodle", svg, plain, color }, Math.max(w, h));
			const size = boundsOf(made);
			// Where the old one was, at the same words.
			const place = atOf(itemsOf(now.props)[0]);
			now.props = {
				...now.props,
				elements: made.map((el) =>
					packItem(
						moved(el, x + (w - size.w) / 2, y + (h - size.h) / 2),
						place,
					),
				),
			};
			next.set(holder.id, now);
		} else if (color) put((el) => recolored(el, color));
		if (words !== undefined) {
			const texts = meant.filter(isTextual);
			if (texts.length > 1)
				return wrong(
					`There are several with text in ${id}: name one of them, ${texts.map((it) => it.id).join(", ")}.`,
				);
			if (texts.length)
				put((el) =>
					isTextual(el) && el.id === texts[0].id ? reworded(el, words) : el,
				);
			else if (isAll) put((el) => el, { about: words });
			else return wrong(`${id} is a picture: it has no \`text\`.`);
		}
		const boxes = () =>
			readInk(now.props).elements.filter(
				(el): el is BoxElement => el.type !== "line" && isMeant(el),
			);
		if (width && boxes().length) {
			const w = (width / 100) * wide;
			const [el] = boxes();
			const { x, y, w: old } = boundsOf(boxes());
			if (one && isTextual(el)) put(() => reworded(el, el.text, w));
			else
				put((it) => shifted(it, w / old, x - (x * w) / old, y - (y * w) / old));
		}
		if (near || side || move) {
			if (!boxes().length) return wrong(`There are only lines in ${id}.`);
			const { x, y, w, h } = boundsOf(boxes());
			const here = places.part(holder.id, one && id);
			if (!near) {
				if (!here) return wrong(`${id} is not to be seen: say \`near\` what.`);
				// Only a side: of the page, at the height that it is at.
				if (side) near = { block: page.at(here.y + here.h / 2), page: true };
			}
			const target: Pick<Target, "near"> = near
				? places.of(near)
				: {
						near: {
							...(here as Box),
							x: (here?.x ?? 0) + (move?.x ?? 0),
							y: (here?.y ?? 0) + (move?.y ?? 0),
						},
					};
			// It shrinks with the page, but does not grow.
			const by = Math.min(1, page.width / wide);
			const unit = 100 / page.width;
			const box = page.place(
				{ w: w * by * unit, h: h * by * unit },
				target.near,
				{
					side,
					except: [id],
					also,
					...(move && { exact: true }),
					...(!isAll && { anchor: places.anchor(holder.id) }),
				},
			);
			if (typeof box === "string") return wrong(box);
			also.push(box);
			const line = isAll
				? page.line(box.block)
				: (page.layout.get(holder.id)?.line ?? 0);
			const [dx, dy] = [box.x / unit - x * by, (box.y - line) / unit - y * by];
			put(
				(it) => shifted(it, by, dx, dy),
				undefined,
				isAll ? box.block : now.beside,
				page.words(isAll ? box.block : holder.id, move ? box : target.near),
			);
		}
	}
	return {
		changed: [...next].map(([block, { props, beside, tell }]) => ({
			block,
			props: props.elements.length ? props : null,
			...(beside && props.elements.length && { beside }),
			parts: tell,
		})),
	};
}

const list = (item: Schema, description: string): Schema => ({
	type: "array",
	items: item,
	minItems: 1,
	maxItems: 20,
	description,
});

export interface DrawTool {
	name: string;
	title: string;
	about: string;
	said: string;
	fields: Record<string, Schema>;
	required: string[];
	/** How it is done well: `ToolSkill` of the editor. */
	skill?: {
		name: string;
		title: string;
		hint: string;
		description: string;
		load(): Promise<{ body: string; files: { path: string; text: string }[] }>;
	};
	around(args: Record<string, unknown>, mine: readonly Mine[]): string[];
	run(
		args: Record<string, unknown>,
		page: DrawPage,
		mine: readonly Mine[],
	): Made | string;
}

/**
 * What a model called something stays its name for it: it goes on using that,
 * also where it was told the id.
 */
class Names {
	private readonly all = new Map<string, { id: string; whole: boolean }>();

	keep(name: string, id: string, whole: boolean) {
		if (this.all.size > 200) this.all.clear();
		this.all.set(name, { id, whole });
	}
	/** The id of that, or of the block of a small drawing. */
	idOf(name: string, mine: readonly Mine[]): string {
		const found = this.all.get(name);
		const holder = found && holderOf(mine, found.id);
		return holder ? (found.whole ? holder.id : found.id) : name;
	}
}

/**
 * What an edit is about. Ids are long, and are copied wrong now and then: with
 * one thing drawn in the note that one is meant. Nothing is taken away on a guess.
 */
function meantBy(
	{ item, remove }: Pick<Change, "item" | "remove">,
	mine: readonly Mine[],
	names: Names,
): string {
	const id = names.idOf(item, mine);
	const isThere = mine.some((it) => it.id === id) || holderOf(mine, id);
	const isOnly = mine.length === 1 && inkSaid(mine[0].props).length === 1;
	return !isThere && !remove && isOnly ? mine[0].id : id;
}

/** For `schema.pageTools` of the editor. */
export function drawTools(texts: string): DrawTool[] {
	const names = new Names();
	return [
		{
			name: "draw",
			title: "Draw over the text",
			about:
				'Put notes, text, shapes, arrows and small drawings over the note, beside words: `{"items":[{"what":"note","text":"Buy milk","near":{"block":"b1","text":"Friday"}}],"why":"…"}`. You say beside which words, or from which to which; where there is room is found for you, and you are told what is covered then. To circle, underline or highlight words themselves use `format_blocks`, which goes with them. A picture, such as a flower or a face, is ONE `doodle` with everything in its `svg`: each item is put where there is room for it, so one made of several items falls apart. Before the first one load the skill `fine-drawing` with use_skill: what is too plain is refused. A diagram of many boxes belongs in a block of its own, not here. Everything stays at its words on a screen of another width as well. Put a note `near` its words rather than joining the two with an arrow.',
			said: `${texts}.wasDrawn`,
			skill: {
				name: SKILL,
				title: `${texts}.skill`,
				hint: `${texts}.skillHint`,
				description:
					"How to draw a finished little picture with the tool draw or change_drawing: a flower, an animal, a person, food, a place. Load it before you draw a doodle.",
				load: () => import("./skill"),
			},
			fields: {
				items: list(
					{
						type: "object",
						properties: {
							what: { type: "string", enum: KINDS },
							...SHARED,
							from: place(
								"Of an arrow or a line: words or something drawn, where it begins.",
							),
							to: place("Where it ends."),
							name: text(
								40,
								"Your name for it, for `item` in the places of others in this call.",
							),
							svg: SVG,
							plain: PLAIN,
						},
						required: ["what"],
						additionalProperties: false,
					},
					"What to draw. What is named comes before what uses the name.",
				),
			},
			required: ["items"],
			around: (args: Record<string, unknown>, mine: readonly Mine[]) =>
				blocksIn(
					(own(args, "items") as Item[]).flatMap(({ near, from, to }) => [
						near,
						from,
						to,
					]),
					mine,
					names,
				),
			run: (
				args: Record<string, unknown>,
				page: DrawPage,
				mine: readonly Mine[],
			) => said(() => run(args, page, mine, names)),
		},
		{
			name: "change_drawing",
			title: "Change what is drawn over the text",
			about:
				'Move, reword, recolor or take away what is drawn over the note: `{"edits":[{"item":"n1","near":{"block":"b2"}}],"why":"…"}`. `item` is an id from reading, such as `- [n1] note (yellow): …`; or the id of the block that it is in, for all of a drawing, such as a doodle. Lines go along with what they are attached to.',
			said: `${texts}.wasChanged`,
			fields: {
				edits: list(
					{
						type: "object",
						properties: {
							item: text(128, "Its id."),
							...SHARED,
							side: {
								...SHARED.side,
								description:
									"As in `draw`. Without `near`: to that side of the page, at the height it is at, as for `move it to the left`; or to that corner of the page.",
							},
							move: {
								type: "object",
								description:
									'A little further from where it is, in percent of the width of the text: `{"x":-10}` is to the left, `{"y":5}` down.',
								properties: {
									x: { type: "number", minimum: -100, maximum: 100 },
									y: { type: "number", minimum: -500, maximum: 500 },
								},
								additionalProperties: false,
							},
							svg: {
								...SVG,
								description:
									"Of a `doodle`: another picture in its place, all of it, as in `draw`; to make it finer, or to add something to it.",
							},
							plain: PLAIN,
							remove: { type: "boolean", description: "Take it away." },
						},
						required: ["item"],
						additionalProperties: false,
					},
					"Each with all that is to be different, and nothing else.",
				),
			},
			required: ["edits"],
			around: (args: Record<string, unknown>, mine: readonly Mine[]) => {
				const edits = own(args, "edits") as Change[];
				return blocksIn(
					edits.flatMap(({ item, near, remove }) => {
						const id = meantBy({ item, remove }, mine, names);
						// All of a drawing leaves where it was: that can be far away.
						const isWhole = mine.some((it) => it.id === id);
						return near && isWhole ? [near] : [{ item: id }, near];
					}),
					mine,
					names,
				);
			},
			run: (
				args: Record<string, unknown>,
				page: DrawPage,
				mine: readonly Mine[],
			) => said(() => change(args, page, mine, names)),
		},
	];
}
