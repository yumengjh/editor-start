/**
 * The board document: plain JSON, no DOM. Elements are immutable; every edit
 * makes new objects, so anything derived from one can be cached by identity.
 */

/** `"auto"` is black on a light board and white on a dark one. */
export type BoardColor = string;

export type InkTool = "pen" | "marker" | "pencil";

export type ShapeKind =
	| "rounded"
	| "rect"
	| "ellipse"
	| "triangle"
	| "diamond"
	| "parallelogram"
	| "hexagon"
	| "star"
	| "bubble"
	| "heart"
	| "cloud"
	| "arrow";

export type TextAlign = "left" | "center" | "right";
export type BoardBackground = "dots" | "grid" | "lines" | "none";

interface Box {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Clockwise, in degrees, about the centre. */
	rotation?: number;
	/** Those with the same one are a picture: chosen and moved together. */
	group?: string;
}

/** A pen stroke. */
export interface InkElement extends Box {
	type: "ink";
	tool: InkTool;
	/** `"none"`: only what is in it is seen. */
	color: BoardColor;
	/** Of what the stroke goes around; left out: nothing. */
	fill?: BoardColor;
	/** Width of the stroke, in the units of `points`. */
	size: number;
	/** Size of the drawing in the units of `points`; it is scaled to `w` × `h`. */
	nw: number;
	nh: number;
	/** Packed points, see `packPoints`. */
	points: string;
}

export interface TextStyle {
	text: string;
	fontSize: number;
	bold?: boolean;
	align?: TextAlign;
	/** Left out: chosen to be readable on the element's own color. */
	textColor?: BoardColor;
}

export interface ShapeElement extends Box, TextStyle {
	type: "shape";
	kind: ShapeKind;
	/** A color or `"none"`. */
	fill: BoardColor;
	stroke: BoardColor;
	strokeWidth: number;
	dash?: boolean;
}

export interface StickyElement extends Box, TextStyle {
	type: "sticky";
	fill: BoardColor;
}

export interface TextElement extends Box, TextStyle {
	type: "text";
	/** Fixed width: long lines wrap. Otherwise the box follows the text. */
	wrap?: boolean;
}

export interface ImageElement extends Box {
	type: "image";
	src: string;
	alt?: string;
}

/** Sides of an element, clockwise from the top. */
export type Side = 0 | 1 | 2 | 3;

export interface LineEnd {
	x: number;
	y: number;
	/** Attached to the middle of a side of this element, and follows it. */
	to?: string;
	/** Not attached: where a curve comes from, as beside words of the text. */
	side?: Side;
}

export interface LineElement {
	id: string;
	type: "line";
	a: LineEnd;
	b: LineEnd;
	route: "straight" | "curved";
	color: BoardColor;
	strokeWidth: number;
	dash?: boolean;
	arrowStart?: boolean;
	arrowEnd?: boolean;
}

export type BoxElement =
	| InkElement
	| ShapeElement
	| StickyElement
	| TextElement
	| ImageElement;
export type BoardElement = BoxElement | LineElement;
export type TextualElement = ShapeElement | StickyElement | TextElement;

export interface BoardData {
	version: 1;
	background?: BoardBackground;
	/** Bottom to top. */
	elements: readonly BoardElement[];
}

export const SHAPE_KINDS: readonly ShapeKind[] = [
	"rounded",
	"rect",
	"ellipse",
	"triangle",
	"diamond",
	"parallelogram",
	"hexagon",
	"star",
	"bubble",
	"heart",
	"cloud",
	"arrow",
];

export const BACKGROUNDS: readonly BoardBackground[] = [
	"dots",
	"grid",
	"lines",
	"none",
];

export const emptyBoard = (): BoardData => ({ version: 1, elements: [] });

let counter = 0;
export function newId(): string {
	counter = (counter + 1) % 46656;
	return `${Date.now().toString(36)}${counter.toString(36)}${Math.random()
		.toString(36)
		.slice(2, 6)}`;
}

/** Which picture it is a part of. */
export const groupOf = (el: BoardElement | undefined): string | undefined =>
	el && el.type !== "line" ? el.group : undefined;

export const isTextual = (el: BoardElement): el is TextualElement =>
	el.type === "shape" || el.type === "sticky" || el.type === "text";

/* ------------------------------------------------------------------ */
/* Reading untrusted data                                              */
/* ------------------------------------------------------------------ */

type Raw = Record<string, unknown>;
const LIMIT = 1e7;

function num(value: unknown, fallback: number, min = -LIMIT, max = LIMIT) {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: fallback;
}
const str = (value: unknown) => (typeof value === "string" ? value : "");
const oneOf = <T extends string>(
	value: unknown,
	allowed: readonly T[],
	fallback: T,
): T => (allowed.includes(value as T) ? (value as T) : fallback);

/** Colors end up in SVG attributes: only hex values and the two keywords. */
function color(value: unknown, fallback: BoardColor): BoardColor {
	return typeof value === "string" &&
		/^(auto|none|#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8})$/i.test(value)
		? value
		: fallback;
}

/** Addresses an image may load from; anything else is dropped. */
export function safeImageUrl(value: unknown): string {
	const url = str(value).trim();
	// Control characters could hide a scheme from the test below.
	for (let i = 0; i < url.length; i++) if (url.charCodeAt(i) < 32) return "";
	if (/^data:/i.test(url))
		return /^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(url)
			? url
			: "";
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url);
	return !scheme || /^(https?|blob)$/i.test(scheme[1]) ? url : "";
}

function textStyle(raw: Raw, fontSize: number): TextStyle {
	const out: TextStyle = {
		text: str(raw.text),
		fontSize: num(raw.fontSize, fontSize, 1, 2000),
	};
	if (raw.bold === true) out.bold = true;
	if (raw.align === "left" || raw.align === "center" || raw.align === "right")
		out.align = raw.align;
	if (raw.textColor !== undefined) out.textColor = color(raw.textColor, "auto");
	return out;
}

function lineEnd(value: unknown): LineEnd | null {
	if (typeof value !== "object" || value === null) return null;
	const raw = value as Raw;
	const end: LineEnd = { x: num(raw.x, 0), y: num(raw.y, 0) };
	if (typeof raw.to === "string") end.to = raw.to;
	if (end.to !== undefined || typeof raw.side === "number") {
		end.side = (Math.round(num(raw.side, 0, 0, 3)) % 4) as Side;
	}
	return end;
}

function readElement(value: unknown): BoardElement | null {
	if (typeof value !== "object" || value === null) return null;
	const raw = value as Raw;
	const id = str(raw.id) || newId();
	if (raw.type === "line") {
		const a = lineEnd(raw.a);
		const b = lineEnd(raw.b);
		if (!a || !b) return null;
		const line: LineElement = {
			id,
			type: "line",
			a,
			b,
			route: oneOf(raw.route, ["straight", "curved"], "straight"),
			color: color(raw.color, "auto"),
			strokeWidth: num(raw.strokeWidth, 2, 0.1, 500),
		};
		if (raw.dash === true) line.dash = true;
		if (raw.arrowStart === true) line.arrowStart = true;
		if (raw.arrowEnd === true) line.arrowEnd = true;
		return line;
	}
	const box: Box = {
		id,
		x: num(raw.x, 0),
		y: num(raw.y, 0),
		w: num(raw.w, 100, 0.01),
		h: num(raw.h, 100, 0.01),
	};
	const rotation = num(raw.rotation, 0) % 360;
	if (rotation) box.rotation = rotation;
	if (str(raw.group)) box.group = str(raw.group).slice(0, 64);
	switch (raw.type) {
		case "ink":
			if (!str(raw.points)) return null;
			return {
				...box,
				type: "ink",
				tool: oneOf(raw.tool, ["pen", "marker", "pencil"], "pen"),
				color: color(raw.color, "auto"),
				...(raw.fill !== undefined && { fill: color(raw.fill, "none") }),
				size: num(raw.size, 32, 0.1),
				nw: num(raw.nw, box.w, 0.01),
				nh: num(raw.nh, box.h, 0.01),
				points: str(raw.points),
			};
		case "shape": {
			const shape: ShapeElement = {
				...box,
				type: "shape",
				...textStyle(raw, 17),
				kind: oneOf(raw.kind, SHAPE_KINDS, "rounded"),
				fill: color(raw.fill, "none"),
				stroke: color(raw.stroke, "auto"),
				strokeWidth: num(raw.strokeWidth, 2, 0, 500),
			};
			if (raw.dash === true) shape.dash = true;
			return shape;
		}
		case "sticky":
			return {
				...box,
				type: "sticky",
				...textStyle(raw, 20),
				fill: color(raw.fill, "#ffe27a"),
			};
		case "text": {
			const text: TextElement = { ...box, type: "text", ...textStyle(raw, 20) };
			if (raw.wrap === true) text.wrap = true;
			return text;
		}
		case "image": {
			const src = safeImageUrl(raw.src);
			if (!src) return null;
			const image: ImageElement = { ...box, type: "image", src };
			if (str(raw.alt)) image.alt = str(raw.alt);
			return image;
		}
	}
	return null;
}

/**
 * Check a board that comes from outside (a document, a server, the
 * clipboard). Anything it cannot read is left out; it never throws.
 */
export function readBoard(value: unknown): BoardData {
	const raw = (typeof value === "object" && value !== null ? value : {}) as Raw;
	const elements: BoardElement[] = [];
	const ids = new Set<string>();
	for (const item of Array.isArray(raw.elements) ? raw.elements : []) {
		const el = readElement(item);
		if (!el || ids.has(el.id)) continue;
		ids.add(el.id);
		elements.push(el);
	}
	const board: BoardData = { version: 1, elements };
	if (raw.background !== undefined)
		board.background = oneOf(raw.background, BACKGROUNDS, "dots");
	return board;
}
