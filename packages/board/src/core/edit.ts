/** Pure edits: elements in, new elements out. */
import {
	boundsOf,
	centerOf,
	type Lookup,
	lineShape,
	lookupIn,
	type Point,
	type Rect,
	rotatePoint,
} from "./geometry";
import {
	type BoardColor,
	type BoardElement,
	type BoxElement,
	groupOf,
	type InkElement,
	isTextual,
	type LineElement,
	type LineEnd,
	newId,
} from "./model";
import { fitText } from "./text";

const mapEnds = (
	line: LineElement,
	change: (end: LineEnd) => LineEnd,
): LineElement => ({ ...line, a: change(line.a), b: change(line.b) });

/** Attached ends follow their element, unless that is moved along anyway. */
const free = (end: LineEnd, change: (p: Point) => Point): LineEnd =>
	end.to === undefined ? change(end) : end;

export function translate<T extends BoardElement>(
	el: T,
	dx: number,
	dy: number,
): T {
	if (el.type === "line")
		return mapEnds(el, (end) =>
			free(end, (p) => ({ x: p.x + dx, y: p.y + dy })),
		) as T;
	return { ...el, x: el.x + dx, y: el.y + dy };
}

/** Scale evenly about a point: works for any mix of elements. */
export function scaleAbout<T extends BoardElement>(
	el: T,
	origin: Point,
	by: number,
): T {
	const at = (p: Point) => ({
		x: origin.x + (p.x - origin.x) * by,
		y: origin.y + (p.y - origin.y) * by,
	});
	if (el.type === "line") return mapEnds(el, (end) => free(end, at)) as T;
	const next = { ...el, ...at(el), w: el.w * by, h: el.h * by } as T &
		BoxElement;
	return (isTextual(next)
		? { ...next, fontSize: next.fontSize * by }
		: next) as unknown as T;
}

export function rotateAbout<T extends BoardElement>(
	el: T,
	origin: Point,
	degrees: number,
): T {
	if (el.type === "line")
		return mapEnds(el, (end) =>
			free(end, (p) => rotatePoint(p, origin, degrees)),
		) as T;
	const box = el as BoxElement;
	const center = rotatePoint(centerOf(box), origin, degrees);
	const rotation = ((((box.rotation ?? 0) + degrees) % 360) + 360) % 360;
	const next = {
		...box,
		x: center.x - box.w / 2,
		y: center.y - box.h / 2,
		rotation,
	};
	if (rotation < 0.01 || rotation > 359.99)
		delete (next as BoxElement).rotation;
	return next as unknown as T;
}

/** Which edges a resize handle moves: -1 left / top, 1 right / bottom. */
export interface Handle {
	x: -1 | 0 | 1;
	y: -1 | 0 | 1;
}

/**
 * Resize one element by moving a handle to a point. The opposite side stays
 * where it is, also when the element is rotated.
 */
export function resizeTo(
	el: BoxElement,
	handle: Handle,
	to: Point,
	options: { min: number; keepRatio: boolean },
): BoxElement {
	const center = centerOf(el);
	const local = rotatePoint(to, center, -(el.rotation ?? 0));
	const grow = (axis: "x" | "y", size: number) => {
		if (!handle[axis]) return size;
		const middle = center[axis];
		return handle[axis] * (local[axis] - middle) + size / 2;
	};
	let w = Math.max(options.min, grow("x", el.w));
	let h = Math.max(options.min, grow("y", el.h));
	if (options.keepRatio && handle.x && handle.y) {
		const scale = Math.max(
			w / el.w,
			h / el.h,
			options.min / Math.min(el.w, el.h),
		);
		w = el.w * scale;
		h = el.h * scale;
	}
	const shift = rotatePoint(
		{ x: (handle.x * (w - el.w)) / 2, y: (handle.y * (h - el.h)) / 2 },
		{ x: 0, y: 0 },
		el.rotation ?? 0,
	);
	const box = {
		x: center.x + shift.x - w / 2,
		y: center.y + shift.y - h / 2,
		w,
		h,
	};
	if (el.type !== "text") return { ...el, ...box };
	// Text: corners scale the letters, sides set the width the lines wrap at.
	if (handle.y) return { ...el, ...box, fontSize: (el.fontSize * w) / el.w };
	const fitted = fitText({ ...el, ...box, wrap: true });
	return keepTop(el, fitted);
}

/** After its height changed, keep the top edge of a rotated element in place. */
export function keepTop<T extends BoxElement>(before: BoxElement, el: T): T {
	if (!el.rotation || el.h === before.h) return el;
	const top = (box: BoxElement) =>
		rotatePoint(
			{ x: box.x + box.w / 2, y: box.y },
			centerOf(box),
			box.rotation ?? 0,
		);
	const middle = centerOf(el);
	const anchor = rotatePoint(
		{ x: middle.x, y: el.y },
		{ x: middle.x, y: el.y + before.h / 2 },
		el.rotation,
	);
	const now = top(el);
	return { ...el, x: el.x + anchor.x - now.x, y: el.y + anchor.y - now.y };
}

/** Remove elements. Lines attached to them keep their ends where they were. */
export function removeElements(
	elements: readonly BoardElement[],
	ids: ReadonlySet<string>,
): BoardElement[] {
	const lookup = lookupIn(elements);
	return elements
		.filter((el) => !ids.has(el.id))
		.map((el) =>
			el.type === "line" ? detach(el, lookup, (id) => ids.has(id)) : el,
		);
}

function detach(
	line: LineElement,
	lookup: Lookup,
	gone: (id: string) => boolean,
): LineElement {
	const a = line.a.to !== undefined && gone(line.a.to);
	const b = line.b.to !== undefined && gone(line.b.to);
	if (!a && !b) return line;
	const shape = lineShape(line, lookup);
	return {
		...line,
		a: a ? { x: shape.a.x, y: shape.a.y } : line.a,
		b: b ? { x: shape.b.x, y: shape.b.y } : line.b,
	};
}

/**
 * Copies with new ids. Lines stay attached to elements copied with them, and
 * otherwise end where the original ended.
 */
export function cloneElements(
	elements: readonly BoardElement[],
	lookup: Lookup,
): BoardElement[] {
	const ids = new Map(elements.map((el) => [el.id, newId()]));
	const groups = new Map(elements.map((el) => [groupOf(el), newId()]));
	return elements.map((el) => {
		const id = ids.get(el.id) as string;
		if (el.type !== "line")
			return { ...el, id, ...(el.group && { group: groups.get(el.group) }) };
		const line = detach(el, lookup, (to) => !ids.has(to));
		return {
			...mapEnds(line, (end) =>
				end.to === undefined ? end : { ...end, to: ids.get(end.to) },
			),
			id,
		};
	});
}

/** A stroke in another color: of one that is filled it is that of the inside. */
export const inked = (el: InkElement, color: BoardColor): InkElement =>
	el.fill && el.fill !== "none" ? { ...el, fill: color } : { ...el, color };

export type Order = "front" | "forward" | "backward" | "back";

export function reorder(
	elements: readonly BoardElement[],
	ids: ReadonlySet<string>,
	order: Order,
): BoardElement[] {
	const picked = elements.filter((el) => ids.has(el.id));
	const rest = elements.filter((el) => !ids.has(el.id));
	if (order === "front") return [...rest, ...picked];
	if (order === "back") return [...picked, ...rest];
	const out = [...elements];
	const up = order === "forward";
	const start = up ? out.length - 2 : 1;
	for (let i = start; up ? i >= 0 : i < out.length; i += up ? -1 : 1) {
		const j = up ? i + 1 : i - 1;
		if (ids.has(out[i].id) && !ids.has(out[j].id))
			[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

export interface Snap {
	dx: number;
	dy: number;
	/** Lines to show: the edges and centres that met. */
	guides: { axis: "x" | "y"; at: number; from: number; to: number }[];
}

/** Pull a moving rectangle to the edges and centres of others nearby. */
export function snapRect(
	moving: Rect,
	others: readonly Rect[],
	within: number,
): Snap {
	const best = { x: { by: within, d: 0 }, y: { by: within, d: 0 } };
	const stops = (r: Rect, axis: "x" | "y") => {
		const size = axis === "x" ? r.w : r.h;
		return [r[axis], r[axis] + size / 2, r[axis] + size];
	};
	for (const axis of ["x", "y"] as const) {
		const mine = stops(moving, axis);
		for (const other of others)
			for (const at of stops(other, axis))
				for (const own of mine) {
					const off = Math.abs(at - own);
					if (off < best[axis].by) best[axis] = { by: off, d: at - own };
				}
	}
	const snap: Snap = { dx: best.x.d, dy: best.y.d, guides: [] };
	const placed = { ...moving, x: moving.x + snap.dx, y: moving.y + snap.dy };
	for (const axis of ["x", "y"] as const) {
		if (best[axis].by >= within) continue;
		const cross = axis === "x" ? "y" : "x";
		const length = axis === "x" ? "h" : "w";
		const found = new Map<number, { from: number; to: number }>();
		for (const other of others)
			for (const at of stops(other, axis))
				for (const own of stops(placed, axis)) {
					if (Math.abs(at - own) > 0.01) continue;
					const key = Math.round(at * 100) / 100;
					const line = found.get(key);
					found.set(key, {
						from: Math.min(line?.from ?? placed[cross], other[cross]),
						to: Math.max(
							line?.to ?? placed[cross] + placed[length],
							other[cross] + other[length],
						),
					});
				}
		for (const [at, line] of found) snap.guides.push({ axis, at, ...line });
	}
	return snap;
}

export const rectsOf = (elements: readonly BoardElement[], lookup: Lookup) =>
	elements.filter((el) => el.type !== "line").map((el) => boundsOf(el, lookup));
