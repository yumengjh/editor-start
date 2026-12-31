import type {
	BoardElement,
	BoxElement,
	LineElement,
	LineEnd,
	Side,
} from "./model";

export interface Point {
	x: number;
	y: number;
}
export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}
/** Canvas / SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export type Lookup = (id: string) => BoardElement | undefined;

export const lookupIn = (elements: readonly BoardElement[]): Lookup => {
	const map = new Map(elements.map((el) => [el.id, el]));
	return (id) => map.get(id);
};

export const distance = (a: Point, b: Point) =>
	Math.hypot(a.x - b.x, a.y - b.y);

export function rotatePoint(p: Point, center: Point, degrees: number): Point {
	if (!degrees) return p;
	const angle = (degrees * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const dx = p.x - center.x;
	const dy = p.y - center.y;
	return {
		x: center.x + dx * cos - dy * sin,
		y: center.y + dx * sin + dy * cos,
	};
}

export const centerOf = (r: Rect): Point => ({
	x: r.x + r.w / 2,
	y: r.y + r.h / 2,
});

export function unionRects(rects: readonly Rect[]): Rect | null {
	if (!rects.length) return null;
	let x1 = Number.POSITIVE_INFINITY;
	let y1 = x1;
	let x2 = -x1;
	let y2 = -x1;
	for (const r of rects) {
		x1 = Math.min(x1, r.x);
		y1 = Math.min(y1, r.y);
		x2 = Math.max(x2, r.x + r.w);
		y2 = Math.max(y2, r.y + r.h);
	}
	return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const rectOfPoints = (points: readonly Point[]): Rect =>
	unionRects(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))) ?? {
		x: 0,
		y: 0,
		w: 0,
		h: 0,
	};

export const intersects = (a: Rect, b: Rect) =>
	a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export const inflate = (r: Rect, by: number): Rect => ({
	x: r.x - by,
	y: r.y - by,
	w: r.w + by * 2,
	h: r.h + by * 2,
});

export const contains = (r: Rect, p: Point) =>
	p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** Corners of a box, clockwise from the top left, with its rotation. */
export function cornersOf(box: Rect & { rotation?: number }): Point[] {
	const center = centerOf(box);
	return [
		{ x: box.x, y: box.y },
		{ x: box.x + box.w, y: box.y },
		{ x: box.x + box.w, y: box.y + box.h },
		{ x: box.x, y: box.y + box.h },
	].map((p) => rotatePoint(p, center, box.rotation ?? 0));
}

/* ------------------------------- lines -------------------------------- */

export interface LineShape {
	a: Point;
	b: Point;
	c1: Point;
	c2: Point;
}

/** Room between a line's end and the element it is attached to. */
const GAP = 6;

/** Away from an element at each of its sides. */
const OUT: readonly Point[] = [
	{ x: 0, y: -1 },
	{ x: 1, y: 0 },
	{ x: 0, y: 1 },
	{ x: -1, y: 0 },
];

/** Middle of an element's side and the direction that leads away from it. */
export function sideAnchor(el: BoxElement, side: Side, gap = GAP) {
	const center = centerOf(el);
	const [dx, dy] = [
		[0, -1],
		[1, 0],
		[0, 1],
		[-1, 0],
	][side];
	const at = rotatePoint(
		{
			x: center.x + dx * (el.w / 2 + gap),
			y: center.y + dy * (el.h / 2 + gap),
		},
		center,
		el.rotation ?? 0,
	);
	const out = rotatePoint({ x: dx, y: dy }, { x: 0, y: 0 }, el.rotation ?? 0);
	return { at, out };
}

function resolveEnd(end: LineEnd, lookup: Lookup) {
	const target = end.to === undefined ? undefined : lookup(end.to);
	return target && target.type !== "line"
		? sideAnchor(target, end.side ?? 0)
		: {
				at: { x: end.x, y: end.y },
				out:
					end.to === undefined && end.side !== undefined ? OUT[end.side] : null,
			};
}

/** Where a line runs, with its attached ends in place. */
export function lineShape(line: LineElement, lookup: Lookup): LineShape {
	const start = resolveEnd(line.a, lookup);
	const end = resolveEnd(line.b, lookup);
	const a = start.at;
	const b = end.at;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	if (line.route === "straight")
		return {
			a,
			b,
			c1: { x: a.x + dx / 3, y: a.y + dy / 3 },
			c2: { x: b.x - dx / 3, y: b.y - dy / 3 },
		};
	const reach = Math.min(Math.max(Math.hypot(dx, dy) * 0.45, 24), 240);
	const wide = Math.abs(dx) >= Math.abs(dy);
	const free = (sign: number): Point =>
		wide
			? { x: sign * (Math.sign(dx) || 1), y: 0 }
			: { x: 0, y: sign * (Math.sign(dy) || 1) };
	const outA = start.out ?? free(1);
	const outB = end.out ?? free(-1);
	return {
		a,
		b,
		c1: { x: a.x + outA.x * reach, y: a.y + outA.y * reach },
		c2: { x: b.x + outB.x * reach, y: b.y + outB.y * reach },
	};
}

export function pointOnLine(s: LineShape, t: number): Point {
	const u = 1 - t;
	const at = (k: "x" | "y") =>
		u * u * u * s.a[k] +
		3 * u * u * t * s.c1[k] +
		3 * u * t * t * s.c2[k] +
		t * t * t * s.b[k];
	return { x: at("x"), y: at("y") };
}

export const sampleLine = (s: LineShape, steps = 24): Point[] =>
	Array.from({ length: steps + 1 }, (_, i) => pointOnLine(s, i / steps));

/** Upright rectangle around an element, without the width of its outline. */
export function boundsOf(el: BoardElement, lookup: Lookup): Rect {
	if (el.type === "line")
		return rectOfPoints(sampleLine(lineShape(el, lookup)));
	return el.rotation
		? rectOfPoints(cornersOf(el))
		: { x: el.x, y: el.y, w: el.w, h: el.h };
}

/** How far an element's drawing reaches beyond `boundsOf`. */
export function bleedOf(el: BoardElement): number {
	switch (el.type) {
		case "line":
			return el.strokeWidth * 3 + 8;
		case "shape":
			return el.strokeWidth;
		case "sticky":
			return 14;
		case "ink":
			return (el.size * el.w) / el.nw;
		default:
			return 1;
	}
}

export function boundsOfAll(
	elements: readonly BoardElement[],
	lookup: Lookup = lookupIn(elements),
	bleed = false,
): Rect | null {
	return unionRects(
		elements.map((el) =>
			bleed ? inflate(boundsOf(el, lookup), bleedOf(el)) : boundsOf(el, lookup),
		),
	);
}

/* ---------------------------- hit testing ----------------------------- */

export function distanceToSegment(p: Point, a: Point, b: Point): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const length = dx * dx + dy * dy;
	const t = length
		? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
		: 0;
	return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

export function distanceToPath(p: Point, path: readonly Point[]): number {
	if (path.length === 1) return distance(p, path[0]);
	let best = Number.POSITIVE_INFINITY;
	for (let i = 1; i < path.length; i++)
		best = Math.min(best, distanceToSegment(p, path[i - 1], path[i]));
	return best;
}

export function insidePolygon(p: Point, polygon: readonly Point[]): boolean {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const a = polygon[i];
		const b = polygon[j];
		if (
			a.y > p.y !== b.y > p.y &&
			p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
		)
			inside = !inside;
	}
	return inside;
}
