/**
 * Where what is drawn lies on this page: at the words it was drawn at, which are
 * elsewhere where the text is wider or narrower, or was written in. The page
 * says where they are (`words.follow`); here it is done to strokes and notes.
 */
import {
	boundsOf,
	type Lookup,
	lineShape,
	lookupIn,
	type Point,
	type Rect,
	unionRects,
} from "../core/geometry";
import { pointsOf } from "../core/ink";
import {
	type BoardElement,
	type InkElement,
	isTextual,
	type LineElement,
	type LineEnd,
} from "../core/model";
import { type InkPoint, packPoints } from "../core/points";
import type { AtWords, Ink } from "./data";
import type { Move, PageWords } from "./editor";

/** As it is seen here, in pixels at a text size of 16. */
export interface Laid extends Ink {
	/** What each of the block has become: several where a line of the text ends. */
	pieces: ReadonlyMap<string, readonly BoardElement[]>;
	/** How much larger or smaller than in the block, by the ids here. */
	by: ReadonlyMap<string, number>;
}

const isStill = ({ sx, sy, dx, dy, from, to }: Move) =>
	sx === 1 && sy === 1 && !dx && !dy && from === undefined && to === undefined;
const sizeOf = ({ sx, sy }: Move) => Math.min(sx, sy);

const onBox = (box: Rect, { sx, sy, dx, dy }: Move): Rect => ({
	x: box.x * sx + dx,
	y: box.y * sy + dy,
	w: box.w * sx,
	h: box.h * sy,
});
const onEnd = (end: LineEnd, { sx, sy, dx, dy }: Move): LineEnd => ({
	...end,
	x: end.x * sx + dx,
	y: end.y * sy + dy,
});

function moved<T extends BoardElement>(el: T, move: Move): T {
	const by = sizeOf(move);
	if (el.type === "line")
		return {
			...el,
			a: onEnd(el.a, move),
			b: onEnd(el.b, move),
			strokeWidth: el.strokeWidth * by,
		};
	return {
		...el,
		...onBox(el, move),
		...(isTextual(el) ? { fontSize: el.fontSize * by } : null),
		...(el.type === "shape" ? { strokeWidth: el.strokeWidth * by } : null),
	};
}

const between = (a: InkPoint, b: InkPoint, x: number): InkPoint => {
	const part = (x - a.x) / (b.x - a.x);
	return { x, y: a.y + (b.y - a.y) * part, p: a.p + (b.p - a.p) * part };
};

/** What of a stroke is between two places, across: each time it is there. */
function cut(el: InkElement, from: number, to: number): InkElement[] {
	const ux = el.nw / el.w || 1;
	const uy = el.nh / el.h || 1;
	const [left, right] = [(from - el.x) * ux, (to - el.x) * ux];
	const runs: InkPoint[][] = [];
	let run: InkPoint[] = [];
	const end = () => {
		if (run.length > 1) runs.push(run);
		run = [];
	};
	const isIn = ({ x }: InkPoint) => x >= left && x <= right;
	let last: InkPoint | null = null;
	for (const point of pointsOf(el)) {
		if (last && last.x !== point.x) {
			const [a, b] = [last, point];
			const edges = [left, right]
				.filter((x) => (a.x < x && x < b.x) || (b.x < x && x < a.x))
				.sort((p, q) => (a.x < b.x ? p - q : q - p));
			for (const x of edges) {
				run.push(between(a, b, x));
				// Out of it, unless it only comes in here.
				if (run.length > 1) end();
			}
		}
		if (isIn(point)) run.push(point);
		else end();
		last = point;
	}
	end();
	return runs.map((points) => {
		const x = Math.min(...points.map((p) => p.x));
		const y = Math.min(...points.map((p) => p.y));
		const nw = Math.max(1, Math.max(...points.map((p) => p.x)) - x);
		const nh = Math.max(1, Math.max(...points.map((p) => p.y)) - y);
		return {
			...el,
			x: el.x + x / ux,
			y: el.y + y / uy,
			w: nw / ux,
			h: nh / uy,
			nw,
			nh,
			points: packPoints(points.map((p) => ({ ...p, x: p.x - x, y: p.y - y }))),
		};
	});
}

function cutLine(el: LineElement, from: number, to: number): LineElement[] {
	const { a, b } = el;
	const at = (x: number) => ({
		x,
		y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || 1),
	});
	const [start, end] = a.x < b.x ? [a, b] : [b, a];
	const left = start.x < from ? { ...start, ...at(from) } : start;
	const right = end.x > to ? { ...end, ...at(to) } : end;
	if (right.x - left.x < 1) return [];
	const [first, last] = a.x < b.x ? [left, right] : [right, left];
	return [{ ...el, a: first, b: last }];
}

/** All of it, for moves that are each for a part of it, across. */
function inPieces(el: BoardElement, moves: readonly Move[]): BoardElement[] {
	const parts = moves.map((move) => ({
		move,
		from: move.from ?? Number.NEGATIVE_INFINITY,
		to: move.to ?? Number.POSITIVE_INFINITY,
	}));
	if (el.type === "line" && !el.a.to && !el.b.to)
		return parts.flatMap(({ move, from, to }) =>
			cutLine(el, from, to).map((each) => moved(each, move)),
		);
	if (el.type === "ink" && !el.rotation && !el.fill)
		return parts.flatMap(({ move, from, to }) =>
			cut(el, from, to).map((each) => moved(each, move)),
		);
	if (el.type === "line") return [moved(el, moves[0])];
	// A frame around words has to hold all of them.
	const boxes = parts.flatMap(({ move, from, to }) => {
		const x = Math.max(el.x, from);
		const w = Math.min(el.x + el.w, to) - x;
		return w > 0 ? onBox({ x, y: el.y, w, h: el.h }, move) : [];
	});
	const box = unionRects(boxes);
	return [box ? { ...el, ...box } : moved(el, moves[0])];
}

const known = new WeakMap<
	BoardElement,
	{ key: string; pieces: BoardElement[] }
>();
/** The same ones as before while it is where it was: they are not drawn anew. */
function piecesOf(el: BoardElement, moves: readonly Move[]): BoardElement[] {
	if (moves.length === 1 && isStill(moves[0])) return [el];
	const key = moves
		.flatMap(({ sx, sy, dx, dy, from, to }) => [sx, sy, dx, dy, from, to])
		.map((value) => value?.toFixed(3))
		.join();
	const before = known.get(el);
	if (before?.key === key) return before.pieces;
	const pieces =
		moves.length === 1 ? [moved(el, moves[0])] : inPieces(el, moves);
	known.set(el, { key, pieces });
	return pieces;
}

const OUT = [
	[0, -1],
	[1, 0],
	[0, 1],
	[-1, 0],
] as const;
/**
 * A line leaves something towards what it goes to. Where that lies on another
 * side of it than it did, the line begins at that side.
 */
function turned(
	el: LineElement,
	lookup: Lookup,
	old: LineElement,
	was: Lookup,
): LineElement {
	const now = lineShape(el, lookup);
	const then = lineShape(old, was);
	const side = (end: LineEnd, from: Point, to: Point, a: Point, b: Point) => {
		const own = end.to === undefined ? undefined : lookup(end.to);
		if (!own || own.type === "line" || end.side === undefined) return end;
		const away = (i: number, p: Point, q: Point) =>
			OUT[i][0] * (q.x - p.x) + OUT[i][1] * (q.y - p.y);
		if (away(end.side, a, b) <= 0 || away(end.side, from, to) > 0) return end;
		const { x, y, w, h } = own;
		const middle = { x: x + w / 2, y: y + h / 2 };
		// How far outside of each side the other end is.
		const off = (i: number) => away(i, middle, to) - (i % 2 ? w : h) / 2;
		const best = ([0, 1, 2, 3] as const).reduce((p, q) =>
			off(q) > off(p) ? q : p,
		);
		return { ...end, side: best };
	};
	const a = side(el.a, now.a, now.b, then.a, then.b);
	const b = side(el.b, now.b, now.a, then.b, then.a);
	return a === el.a && b === el.b ? el : { ...el, a, b };
}

const keys = new WeakMap<object, string>();
/** Of what is at the same words, and so stays together. */
export function keyOf(at: AtWords): string {
	let key = keys.get(at);
	if (key === undefined) {
		key = JSON.stringify([
			at.width,
			at.at,
			at.text,
			at.length,
			at.box,
			at.over,
		]);
		keys.set(at, key);
	}
	return key;
}

/** Without a page: as it is in the block, whose sheet shrinks with the text. */
export function unlaid(ink: Ink): Laid {
	return {
		...ink,
		pieces: new Map(ink.elements.map((el) => [el.id, [el]])),
		by: new Map(),
	};
}

export function layInk(ink: Ink, words: PageWords): Laid {
	const usual: AtWords = { width: ink.width };
	const wordsOf = (id: string) => {
		const at = ink.at.get(id);
		return at && !Array.isArray(at) ? (at as AtWords) : usual;
	};
	const bounds = new Map<string, Rect>();
	for (const el of ink.elements) {
		if (Array.isArray(ink.at.get(el.id))) continue;
		const key = keyOf(wordsOf(el.id));
		const all = unionRects([
			...(bounds.has(key) ? [bounds.get(key) as Rect] : []),
			boundsOf(el, ink.lookup),
		]);
		if (all) bounds.set(key, all);
	}
	const moves = new Map<string, Move[]>();
	const movesOf = (id: string) => {
		const at = wordsOf(id);
		const key = keyOf(at);
		let all = moves.get(key);
		if (!all) {
			all = words.follow(at, bounds.get(key) ?? { x: 0, y: 0, w: 0, h: 0 });
			moves.set(key, all);
		}
		return all;
	};

	const taken = new Set(ink.elements.map(({ id }) => id));
	const pieces = new Map<string, BoardElement[]>();
	const by = new Map<string, number>();
	for (const el of ink.elements) {
		const at = ink.at.get(el.id);
		if (el.type === "line" && Array.isArray(at)) {
			// Each end is at words of its own, or at something that is drawn.
			const [a, b] = [el.a, el.b].map((end, i) => {
				const own = at[i] as AtWords | null;
				if (!own) return end;
				const [move] = words.follow(own, { x: end.x, y: end.y, w: 0, h: 0 });
				return onEnd(end, move);
			});
			const isSame = [a, b].every((end, i) => {
				const old = i ? el.b : el.a;
				return end.x === old.x && end.y === old.y;
			});
			pieces.set(el.id, [isSame ? el : { ...el, a, b }]);
			continue;
		}
		const all = movesOf(el.id);
		const made = piecesOf(el, all);
		let n = 0;
		pieces.set(
			el.id,
			made.map((piece, i) => {
				if (!i) return piece;
				let id: string;
				do id = `${el.id}~${++n}`;
				while (taken.has(id));
				taken.add(id);
				if (piece.id !== id) piece.id = id;
				return piece;
			}),
		);
		for (const { id } of pieces.get(el.id) ?? []) by.set(id, sizeOf(all[0]));
	}
	const lookup = lookupIn([...pieces.values()].flat());
	for (const [id, [el]] of pieces) {
		if (el?.type !== "line") continue;
		const old = ink.elements.find((it) => it.id === id) as LineElement;
		pieces.set(id, [turned(el, lookup, old, ink.lookup)]);
	}
	const elements = [...pieces.values()].flat();
	return {
		width: words.width,
		elements,
		lookup: lookupIn(elements),
		at: ink.at,
		pieces,
		by,
	};
}
