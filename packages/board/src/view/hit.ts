import {
	boundsOf,
	centerOf,
	contains,
	cornersOf,
	distanceToPath,
	inflate,
	insidePolygon,
	intersects,
	type Lookup,
	lineShape,
	type Point,
	type Rect,
	rotatePoint,
	sampleLine,
} from "../core/geometry";
import { pointsOf } from "../core/ink";
import type { BoardElement, BoxElement, InkElement } from "../core/model";
import { shapePath } from "../core/shapes";

/** A point in the element's own space, with its rotation undone. */
export function toLocal(el: BoxElement, p: Point): Point {
	const at = rotatePoint(p, centerOf(el), -(el.rotation ?? 0));
	return { x: at.x - el.x, y: at.y - el.y };
}

const isFilled = (el: InkElement) => Boolean(el.fill) && el.fill !== "none";

let probe: CanvasRenderingContext2D | null = null;

export function strokeDistance(el: InkElement, p: Point): number {
	const local = toLocal(el, p);
	const scale = el.w / el.nw;
	return (
		distanceToPath(
			{ x: local.x / scale, y: (local.y * el.nh) / el.h },
			pointsOf(el),
		) *
			scale -
		(el.size * scale) / 2
	);
}

export function hits(
	el: BoardElement,
	p: Point,
	tolerance: number,
	lookup: Lookup,
): boolean {
	if (el.type === "line")
		return (
			distanceToPath(p, sampleLine(lineShape(el, lookup))) <=
			tolerance + el.strokeWidth / 2
		);
	const local = toLocal(el, p);
	if (!contains(inflate({ x: 0, y: 0, w: el.w, h: el.h }, tolerance), local))
		return false;
	if (el.type === "ink")
		return (
			strokeDistance(el, p) <= tolerance ||
			(isFilled(el) &&
				insidePolygon(
					{ x: (local.x * el.nw) / el.w, y: (local.y * el.nh) / el.h },
					pointsOf(el),
				))
		);
	if (el.type !== "shape") return true;
	probe ??= document.createElement("canvas").getContext("2d");
	if (!probe) return true;
	const path = new Path2D(shapePath(el.kind, el.w, el.h));
	probe.lineWidth = el.strokeWidth + tolerance * 2;
	return (
		probe.isPointInPath(path, local.x, local.y) ||
		probe.isPointInStroke(path, local.x, local.y)
	);
}

export function topmost(
	elements: readonly BoardElement[],
	p: Point,
	tolerance: number,
	lookup: Lookup,
	accept: (el: BoardElement) => boolean = () => true,
): BoardElement | null {
	for (let i = elements.length - 1; i >= 0; i--) {
		const el = elements[i];
		if (accept(el) && hits(el, p, tolerance, lookup)) return el;
	}
	return null;
}

/** Elements touched by a selection rectangle. */
export function inRect(
	elements: readonly BoardElement[],
	rect: Rect,
	lookup: Lookup,
): BoardElement[] {
	return elements.filter((el) => {
		if (!intersects(boundsOf(el, lookup), rect)) return false;
		if (el.type === "line")
			return sampleLine(lineShape(el, lookup)).some((p) => contains(rect, p));
		if (el.type === "ink")
			return pointsOf(el).some((p) => contains(rect, inkToBoard(el, p)));
		return true;
	});
}

export function inkToBoard(el: InkElement, p: Point): Point {
	return rotatePoint(
		{ x: el.x + (p.x * el.w) / el.nw, y: el.y + (p.y * el.h) / el.nh },
		centerOf(el),
		el.rotation ?? 0,
	);
}

/** Elements that lie for the most part inside a lasso. */
export function inLasso(
	elements: readonly BoardElement[],
	polygon: readonly Point[],
	lookup: Lookup,
): BoardElement[] {
	return elements.filter((el) => {
		const points =
			el.type === "line"
				? sampleLine(lineShape(el, lookup), 12)
				: el.type === "ink"
					? pointsOf(el).map((p) => inkToBoard(el, p))
					: [...cornersOf(el), centerOf(el)];
		const inside = points.filter((p) => insidePolygon(p, polygon)).length;
		return inside >= points.length * 0.6;
	});
}
