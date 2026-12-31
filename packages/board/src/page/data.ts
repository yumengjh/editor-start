/**
 * What is drawn over the text of a document, as the document has it: in
 * Markdown and in HTML. Nothing of the view: it also runs where there is no page.
 *
 * A block of it takes no room. It lies at a line between two blocks, and what is
 * in it is drawn from the left end of that line.
 */

import { describe } from "../core/describe";
import { type Lookup, lineShape, lookupIn, type Point } from "../core/geometry";
import { pointsOf } from "../core/ink";
import {
	type BoardElement,
	type InkElement,
	isTextual,
	type LineElement,
	type LineEnd,
	readBoard,
} from "../core/model";
import { paint } from "../core/paint";
import { isStandIn } from "../core/standin";
import { escapeXml, hash, svgPainter } from "../core/svg";
import { FONT_FAMILY } from "../core/text";
import type { PageWords } from "./editor";
import { layInk } from "./lay";

/**
 * The words that something is at (`AtWords` of the editor, which reads and
 * writes it): `width` is that of the text where it was drawn.
 */
export interface AtWords {
	width: number;
	at?: number;
	text?: string;
	length?: number;
	box?: readonly [number, number, number, number];
	rows?: number;
	over?: true;
}
/** Of a line it can be one for each end; null: that one is attached. */
export type InkAt = AtWords | readonly [AtWords | null, AtWords | null];

/** A stroke in the document: what goes without saying is left out. */
export interface InkStroke {
	id: string;
	type?: undefined;
	/** Default "pen". */
	tool?: "marker" | "pencil";
	/** Default "auto": the color of the text. */
	color?: string;
	/** Of what it goes around. */
	fill?: string;
	/** Of a picture that is one thing: the same for all of its strokes. */
	group?: string;
	/** In eighths of a pixel, like the points; see `InkElement`. */
	size: number;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Degrees, clockwise. */
	rotation?: number;
	/** Only where it was made larger or smaller after it was drawn. */
	nw?: number;
	nh?: number;
	points: string;
}

/** A stroke, or a note, a shape, a line, a text or a picture as a board has it. */
export type InkItem = (InkStroke | Exclude<BoardElement, InkElement>) & {
	at?: InkAt;
};

/** Not an interface: the editor's props are a `Record<string, unknown>`. */
export type InkProps = {
	/**
	 * How wide the text was where it was drawn, in pixels at a text size of 16.
	 * Where the text is narrower the drawing shrinks with it.
	 */
	width: number;
	/** What it is a picture of, where that was said: nobody can read strokes. */
	about?: string;
	/** Bottom to top. */
	elements: readonly InkItem[];
};

export const INK_TYPE = "ink";
/** The text size that the numbers are for. */
export const BASE = 16;
const UNIT = 8;
const WIDTH = 736;

const round = (value: number) => Math.round(value * 100) / 100;
const roundEnd = (end: LineEnd): LineEnd => ({
	...end,
	x: round(end.x),
	y: round(end.y),
});

export function packItem(el: BoardElement, at?: InkAt): InkItem {
	const item: InkItem = pack(el);
	return at ? { ...item, at } : item;
}
function pack(el: BoardElement): InkItem {
	if (el.type === "line")
		return {
			...el,
			a: roundEnd(el.a),
			b: roundEnd(el.b),
			strokeWidth: round(el.strokeWidth),
		};
	const box = {
		x: round(el.x),
		y: round(el.y),
		w: round(el.w),
		h: round(el.h),
		...(el.rotation ? { rotation: round(el.rotation) } : null),
	};
	if (el.type !== "ink") {
		const item = { ...el, ...box };
		if (isTextual(item)) item.fontSize = round(item.fontSize);
		if (item.type === "shape") item.strokeWidth = round(item.strokeWidth);
		return item;
	}
	const stroke: InkStroke = {
		id: el.id,
		size: round(el.size),
		...box,
		points: el.points,
	};
	if (el.tool !== "pen") stroke.tool = el.tool;
	if (el.color !== "auto") stroke.color = el.color;
	if (el.fill && el.fill !== "none") stroke.fill = el.fill;
	if (el.group) stroke.group = el.group;
	if (
		Math.abs(el.nw - el.w * UNIT) > 0.1 ||
		Math.abs(el.nh - el.h * UNIT) > 0.1
	) {
		stroke.nw = round(el.nw);
		stroke.nh = round(el.nh);
	}
	return stroke;
}

const read = new WeakMap<object, BoardElement | null>();

/** Whatever the document holds: what cannot be read is left out. */
export function readItem(value: unknown): BoardElement | null {
	if (typeof value !== "object" || value === null) return null;
	let el = read.get(value);
	if (el === undefined) {
		const raw = value as { type?: unknown; w?: unknown; h?: unknown };
		const [found] = readBoard({
			elements: [
				raw.type === undefined
					? {
							nw: Number(raw.w) * UNIT,
							nh: Number(raw.h) * UNIT,
							...raw,
							type: "ink",
						}
					: raw,
			],
		}).elements;
		el =
			found && (found.type !== "ink" || pointsOf(found).length) ? found : null;
		read.set(value, el);
	}
	return el;
}

const isNumber = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);
function readWords(value: unknown): AtWords | null {
	if (typeof value !== "object" || value === null) return null;
	const { width, at, text, length, box, rows, over } = value as AtWords;
	if (!isNumber(width) || width < 50 || width > 1e4) return null;
	const isWhole =
		isNumber(at) &&
		Math.abs(at) < 1e6 &&
		typeof text === "string" &&
		text.length > 0 &&
		Array.isArray(box) &&
		box.length === 4 &&
		box.every(isNumber) &&
		box[2] > 0 &&
		box[3] > 0;
	if (!isWhole) return { width };
	return {
		width,
		at: Math.round(at),
		text: text.slice(0, 200),
		...(isNumber(length) &&
			length > 0 && { length: Math.min(1e5, Math.round(length)) }),
		box,
		...(isNumber(rows) && rows > 1 && { rows: Math.min(1e4, rows) }),
		...(over === true && { over }),
	};
}
const placesRead = new WeakMap<object, InkAt | null>();
/** At which words the document has it. */
export function atOf(value: unknown): InkAt | undefined {
	const raw = (value as { at?: unknown } | null)?.at;
	if (typeof raw !== "object" || raw === null) return undefined;
	let at = placesRead.get(raw);
	if (at === undefined) {
		at = Array.isArray(raw)
			? [readWords(raw[0]), readWords(raw[1])]
			: readWords(raw);
		placesRead.set(raw, at);
	}
	return at ?? undefined;
}

/** Those of a block; `strokes` is what the first drafts called them. */
export const itemsOf = (props: Record<string, unknown>): readonly unknown[] => {
	const all = props.elements ?? props.strokes;
	return Array.isArray(all) ? all : [];
};

export interface Ink {
	width: number;
	elements: readonly BoardElement[];
	lookup: Lookup;
	/** By id: the words that it is at, where that is known. */
	at: ReadonlyMap<string, InkAt>;
}

const inks = new WeakMap<object, Ink>();
export function readInk(props: Record<string, unknown>): Ink {
	let ink = inks.get(props);
	if (!ink) {
		const width = Number(props.width);
		const ids = new Set<string>();
		const elements: BoardElement[] = [];
		const at = new Map<string, InkAt>();
		for (const value of itemsOf(props)) {
			const el = readItem(value);
			if (!el || ids.has(el.id)) continue;
			ids.add(el.id);
			elements.push(el);
			const own = atOf(value);
			if (own && (el.type === "line" || !Array.isArray(own)))
				at.set(el.id, own);
		}
		ink = {
			width: width >= 50 && width <= 1e4 ? width : WIDTH,
			elements,
			lookup: lookupIn(elements),
			at,
		};
		inks.set(props, ink);
	}
	return ink;
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

const n = (value: number) => String(Math.round(value * 1e4) / 1e4);

/** The page's own text has other letters, spaces and slants. */
const PLAIN = `font-family:${escapeXml(FONT_FAMILY)};font-style:normal;letter-spacing:normal;word-spacing:normal;text-indent:0;line-height:normal;white-space:pre`;

/** Whether one sees the text through it: a line does not even take room. */
const openness = (el: BoardElement) =>
	el.type === "line"
		? ' data-open="line"'
		: (el.type === "ink" && (el.fill ?? "none") === "none") ||
				(el.type === "shape" && el.fill === "none" && !el.text)
			? ' data-open=""'
			: "";

const drawings = new WeakMap<BoardElement, string>();
/** One of them, with the texture it needs. */
export function itemSvg(el: BoardElement, lookup: Lookup): string {
	let svg = drawings.get(el);
	if (svg === undefined) {
		const painter = svgPainter(`yb${hash(el.id)}`, "currentColor");
		const drawn = painter.draw(paint(el, lookup));
		const style = isTextual(el) && el.text ? ` style="${PLAIN}"` : "";
		svg = `${painter.defs()}<g data-id="${escapeXml(el.id)}"${openness(el)}${style}>${drawn}</g>`;
		// A line depends on what it is attached to, so it is not kept.
		if (el.type !== "line") drawings.set(el, svg);
	}
	return svg;
}

const isMarker = (el: BoardElement) =>
	el.type === "ink" && el.tool === "marker";

export interface Layer {
	marker: boolean;
	elements: BoardElement[];
}

/**
 * Markers multiply with what is below, and so are on sheets of their own. All of
 * them are under the pens, but over a note or a picture that they were drawn on.
 */
export function layersOf(elements: readonly BoardElement[]): Layer[] {
	const under: Layer = { marker: true, elements: [] };
	const layers: Layer[] = [];
	let boxes = false;
	for (const el of elements) {
		const marker = isMarker(el);
		if (marker && !boxes) {
			under.elements.push(el);
			continue;
		}
		if (el.type !== "ink" && el.type !== "line") boxes = true;
		const last = layers[layers.length - 1];
		if (last?.marker === marker) last.elements.push(el);
		else layers.push({ marker, elements: [el] });
	}
	return under.elements.length ? [under, ...layers] : layers;
}

/**
 * The sheet of a layer. Styles are inline, for exported HTML has no stylesheet;
 * a dark theme says that markers do not multiply: they could not be seen.
 */
export function sheetAttributes(width: number, layer: Layer, first: boolean) {
	const words = wordsOf(layer.elements);
	return {
		viewBox: `0 0 ${n(width)} 1`,
		style: `position:absolute;top:0;left:0;z-index:${layer.marker && first ? 1 : 2};width:min(100%,${n(width / BASE)}em);height:auto;max-width:none;overflow:visible;pointer-events:none${layer.marker ? ";mix-blend-mode:var(--fo-marker-blend,multiply)" : ""}`,
		...(words
			? { role: "img", "aria-label": words }
			: { "aria-hidden": "true" }),
	};
}

/** What can be read in it, and what its pictures are called. */
const wordsOf = (elements: readonly BoardElement[]) =>
	elements
		.map((el) =>
			isTextual(el) ? el.text : el.type === "image" ? (el.alt ?? "") : "",
		)
		.filter((text) => text.trim())
		.join("\n");

/** `floats`: the preview's styles know by it that it is not in the way. */
export function inkHtml(props: Record<string, unknown>): string {
	return `<div class="floats" data-block="${INK_TYPE}" style="position:relative;height:0;margin:0">${sheetsHtml(readInk(props))}</div>`;
}

type Drawn = Pick<Ink, "width" | "elements" | "lookup">;
function sheetsHtml({ width, elements, lookup }: Drawn) {
	const sheets = layersOf(elements).map((layer, i) => {
		const attributes = Object.entries(sheetAttributes(width, layer, i === 0))
			.map(([name, value]) => `${name}="${escapeXml(value)}"`)
			.join(" ");
		return `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${layer.elements.map((el) => itemSvg(el, lookup)).join("")}</svg>`;
	});
	return sheets.join("");
}

const followed = new WeakMap<HTMLElement, string>();
/** In a page with a script: what was finished without one goes to its words. */
function followInk(element: HTMLElement, block: Block, words: PageWords) {
	const ink = readInk(block.props);
	const html = sheetsHtml(ink.at.size ? layInk(ink, words) : ink);
	if ((followed.get(element) ?? sheetsHtml(ink)) === html) return;
	element.innerHTML = html;
	followed.set(element, html);
}

type Block = { props: InkProps };

/** What is in it, in words, with the ids that change it. */
export function inkSaid(props: Record<string, unknown>) {
	const { elements, lookup } = readInk(props);
	const { about } = props;
	return [
		...(typeof about === "string" && about
			? [{ text: `a small drawing of: ${about.slice(0, 200)}` }]
			: []),
		...describe(elements, { ids: true, lookup }),
	];
}

export const inkSchema = {
	type: INK_TYPE,
	content: false,
	defaults: (): InkProps => ({ width: WIDTH, elements: [] }),
	floats: () => true,
	follow: followInk,
	// On one line: a drawing is not for reading in the source.
	toMarkdown: (block: Block) =>
		`\`\`\`block:${INK_TYPE}\n${JSON.stringify({ props: block.props })}\n\`\`\``,
	toHtml: (block: Block) => inkHtml(block.props),
	// Notes and labels count as text and can be searched for, as on a board.
	plainText: (block: Block) =>
		readInk(block.props)
			.elements.filter(isTextual)
			.map((el) => el.text)
			.filter(Boolean)
			.join("\n"),
	describe: (block: Block) => {
		const said = inkSaid(block.props);
		return said.length
			? [{ text: "Over the text at this place, not a part of it:" }, ...said]
			: [];
	},
	/** One that is still being stored is left alone: what is there is not it. */
	pictures: {
		of: (block: Block) =>
			readInk(block.props).elements.flatMap((el) =>
				el.type === "image" && !isStandIn(el.src) ? el.src : [],
			),
		swap: (block: Block, from: string, to: string) => {
			let found = false;
			const elements = itemsOf(block.props).map((item) => {
				const el = readItem(item);
				if (el?.type !== "image" || el.src !== from) return item;
				found = true;
				return { ...(item as object), src: to };
			}) as InkItem[];
			return found ? { elements } : null;
		},
	},
};

/* ------------------------------------------------------------------ */
/* From a block to the page, and back                                  */
/* ------------------------------------------------------------------ */

/** All of it larger or smaller, and moved down. Strokes have units of their own. */
export function placed<T extends BoardElement>(
	el: T,
	by: number,
	dy: number,
): T {
	const at = (p: Point) => ({ x: p.x * by, y: p.y * by + dy });
	if (el.type === "line")
		return {
			...el,
			a: { ...el.a, ...at(el.a) },
			b: { ...el.b, ...at(el.b) },
			strokeWidth: el.strokeWidth * by,
		};
	return {
		...el,
		...at(el),
		w: el.w * by,
		h: el.h * by,
		...(isTextual(el) ? { fontSize: el.fontSize * by } : null),
		...(el.type === "shape" ? { strokeWidth: el.strokeWidth * by } : null),
	};
}

/** Where its ends are now, for whom what it is attached to is not there. */
export function settled(line: LineElement, lookup: Lookup): LineElement {
	const { a, b } = lineShape(line, lookup);
	return { ...line, a: { ...line.a, ...a }, b: { ...line.b, ...b } };
}
