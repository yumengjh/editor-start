import type { InkElement, InkTool } from "./model";
import { type InkPoint, unpackPoints } from "./points";

const f = (n: number) => String(Math.round(n * 100) / 100);

const cache = new WeakMap<InkElement, InkPoint[]>();
export function pointsOf(el: InkElement): InkPoint[] {
	let points = cache.get(el);
	if (!points) {
		points = unpackPoints(el.points);
		cache.set(el, points);
	}
	return points;
}

/** A smooth line through the middle of each step. */
function curve(points: readonly { x: number; y: number }[]): string {
	let d = "";
	for (let i = 1; i < points.length - 1; i++) {
		const c = points[i];
		const n = points[i + 1];
		d += `Q${f(c.x)} ${f(c.y)} ${f((c.x + n.x) / 2)} ${f((c.y + n.y) / 2)}`;
	}
	const last = points[points.length - 1];
	return `${d}L${f(last.x)} ${f(last.y)}`;
}

/** Line along the stroke, for tools of constant width. */
export function centerLine(points: readonly InkPoint[]): string {
	const first = points[0];
	if (!first) return "";
	const start = `M${f(first.x)} ${f(first.y)}`;
	// A dot still needs a length to be drawn.
	return points.length < 2
		? `${start}L${f(first.x + 0.1)} ${f(first.y)}`
		: start + curve(points);
}

/** All that a stroke goes around, as if its ends were joined. */
export const insideOf = (points: readonly InkPoint[]): string =>
	`M${points.map(({ x, y }) => `${f(x)} ${f(y)}`).join("L")}Z`;

/** How wide the stroke is at a point: a half width. */
const radius = (tool: InkTool, size: number, p: number) =>
	(size / 2) * (tool === "pencil" ? 0.6 + 0.6 * p : 0.4 + 0.9 * p);

function dot(x: number, y: number, r: number) {
	return `M${f(x - r)} ${f(y)}A${f(r)} ${f(r)} 0 1 1 ${f(x + r)} ${f(y)}A${f(r)} ${f(r)} 0 1 1 ${f(x - r)} ${f(y)}Z`;
}

/**
 * Outline of a stroke whose width follows the pressure, to be filled with the
 * nonzero rule. It is cut at sharp corners into pieces with round ends that
 * overlap, so corners stay round and the outline never folds over itself.
 */
export function strokeOutline(
	raw: readonly InkPoint[],
	tool: InkTool,
	size: number,
): string {
	const points = raw.filter(
		(p, i) => !i || Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y) > 0.01,
	);
	if (!points.length) return "";
	if (points.length === 1)
		return dot(points[0].x, points[0].y, radius(tool, size, points[0].p));

	const dirs: { x: number; y: number }[] = [];
	for (let i = 1; i < points.length; i++) {
		const dx = points[i].x - points[i - 1].x;
		const dy = points[i].y - points[i - 1].y;
		const length = Math.hypot(dx, dy);
		dirs.push({ x: dx / length, y: dy / length });
	}

	let d = "";
	let start = 0;
	for (let i = 1; i < points.length; i++) {
		const corner =
			i < points.length - 1 &&
			dirs[i - 1].x * dirs[i].x + dirs[i - 1].y * dirs[i].y < 0.35;
		if (!corner && i < points.length - 1) continue;
		d += piece(points, dirs, start, i, tool, size);
		start = i;
	}
	return d;
}

function piece(
	points: readonly InkPoint[],
	dirs: readonly { x: number; y: number }[],
	from: number,
	to: number,
	tool: InkTool,
	size: number,
): string {
	const left: { x: number; y: number }[] = [];
	const right: { x: number; y: number }[] = [];
	for (let i = from; i <= to; i++) {
		const before = dirs[i === from ? i : i - 1];
		const after = dirs[i === to ? i - 1 : i];
		let nx = -(before.y + after.y);
		let ny = before.x + after.x;
		const length = Math.hypot(nx, ny) || 1;
		const r = radius(tool, size, points[i].p);
		nx = (nx / length) * r;
		ny = (ny / length) * r;
		left.push({ x: points[i].x + nx, y: points[i].y + ny });
		right.push({ x: points[i].x - nx, y: points[i].y - ny });
	}
	right.reverse();
	const startR = radius(tool, size, points[from].p);
	const endR = radius(tool, size, points[to].p);
	const cap = (r: number, p: { x: number; y: number }) =>
		`A${f(r)} ${f(r)} 0 0 0 ${f(p.x)} ${f(p.y)}`;
	return `M${f(left[0].x)} ${f(left[0].y)}${curve(left)}${cap(endR, right[0])}${curve(right)}${cap(startR, left[0])}Z`;
}
