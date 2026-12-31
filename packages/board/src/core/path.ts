/** The `d` of an SVG path as points along it: no DOM, for a pen to follow. */
import type { Point } from "./geometry";

const NUMBERS: Record<string, number> = {
	m: 2,
	l: 2,
	h: 1,
	v: 1,
	c: 6,
	s: 4,
	q: 4,
	t: 2,
	a: 7,
	z: 0,
};
const TOKEN = /([a-z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)|[\s,]+/giy;

/** Undefined where it is not a path. */
function commands(d: string): [string, number[]][] | undefined {
	const out: [string, number[]][] = [];
	let at = 0;
	let name = "";
	let numbers: number[] = [];
	const end = () => {
		if (!name) return numbers.length === 0;
		const count = NUMBERS[name.toLowerCase()];
		if (!count) {
			out.push([name, []]);
			return numbers.length === 0;
		}
		if (!numbers.length || numbers.length % count) return false;
		for (let i = 0; i < numbers.length; i += count) {
			// More points after a "move" are lines.
			const next =
				i && name === "m" ? "l" : i && name === "M" ? "L" : (name as string);
			out.push([next, numbers.slice(i, i + count)]);
		}
		return true;
	};
	while (at < d.length) {
		// The two flags of an arc may stand without anything between them.
		const flag =
			name.toLowerCase() === "a" && [3, 4].includes(numbers.length % 7);
		if (flag && /[01]/.test(d[at])) {
			numbers.push(Number(d[at++]));
			continue;
		}
		TOKEN.lastIndex = at;
		const found = TOKEN.exec(d);
		if (!found) return undefined;
		at = TOKEN.lastIndex;
		if (found[1]) {
			if (!(found[1].toLowerCase() in NUMBERS) || !end()) return undefined;
			name = found[1];
			numbers = [];
		} else if (found[2]) numbers.push(Number(found[2]));
	}
	return end() ? out : undefined;
}

const STEPS = 16;
type Curve = (t: number) => Point;

/** Center and angles of an arc, as the SVG specification has it. */
function arc(from: Point, to: Point, n: number[]): Curve {
	let [rx, ry] = [Math.abs(n[0]), Math.abs(n[1])];
	const turn = (n[2] * Math.PI) / 180;
	const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
	const [dx, dy] = [(from.x - to.x) / 2, (from.y - to.y) / 2];
	const x = cos * dx + sin * dy;
	const y = cos * dy - sin * dx;
	if (!rx || !ry || (!dx && !dy))
		return (t) => ({
			x: from.x + (to.x - from.x) * t,
			y: from.y + (to.y - from.y) * t,
		});
	const large = Math.sqrt((x * x) / (rx * rx) + (y * y) / (ry * ry));
	if (large > 1) {
		rx *= large;
		ry *= large;
	}
	const under = rx * rx * y * y + ry * ry * x * x;
	const by =
		Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under)) *
		(Boolean(n[3]) === Boolean(n[4]) ? -1 : 1);
	const [cx, cy] = [(by * rx * y) / ry, (-by * ry * x) / rx];
	const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
	let sweep = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
	if (n[4] && sweep < 0) sweep += 2 * Math.PI;
	if (!n[4] && sweep > 0) sweep -= 2 * Math.PI;
	const middle = {
		x: cos * cx - sin * cy + (from.x + to.x) / 2,
		y: sin * cx + cos * cy + (from.y + to.y) / 2,
	};
	return (t) => {
		const angle = start + sweep * t;
		const [ax, ay] = [rx * Math.cos(angle), ry * Math.sin(angle)];
		return {
			x: middle.x + cos * ax - sin * ay,
			y: middle.y + sin * ax + cos * ay,
		};
	};
}

function bezier(points: Point[]): Curve {
	return (t) => {
		let left = points;
		while (left.length > 1)
			left = left.slice(1).map((p, i) => ({
				x: left[i].x + (p.x - left[i].x) * t,
				y: left[i].y + (p.y - left[i].y) * t,
			}));
		return left[0];
	};
}

/** One list of points for each time the pen is put down. */
export function pathPoints(d: string): Point[][] | undefined {
	const all = commands(d);
	if (!all?.length || all[0][0].toLowerCase() !== "m") return undefined;
	const strokes: Point[][] = [];
	let at: Point = { x: 0, y: 0 };
	let begun = at;
	/** What a smooth curve goes on from. */
	let handle: { of: string; at: Point } | undefined;
	const add = (curve: Curve, steps: number) => {
		if (!strokes.length || !strokes[strokes.length - 1].length)
			strokes.push([at]);
		const stroke = strokes[strokes.length - 1];
		for (let i = 1; i <= steps; i++) stroke.push(curve(i / steps));
	};
	for (const [name, n] of all) {
		const kind = name.toLowerCase();
		const base = name === kind ? at : { x: 0, y: 0 };
		const point = (i: number) => ({ x: base.x + n[i], y: base.y + n[i + 1] });
		const mirrored = (of: string) =>
			handle?.of === of
				? { x: 2 * at.x - handle.at.x, y: 2 * at.y - handle.at.y }
				: at;
		let to = at;
		let next: typeof handle;
		if (kind === "m") {
			to = point(0);
			begun = to;
			strokes.push([to]);
		} else if (kind === "z") {
			to = begun;
			add(bezier([at, to]), 4);
		} else if (kind === "h" || kind === "v" || kind === "l") {
			to =
				kind === "l"
					? point(0)
					: kind === "h"
						? { x: base.x + n[0], y: at.y }
						: { x: at.x, y: base.y + n[0] };
			add(bezier([at, to]), 4);
		} else if (kind === "a") {
			to = point(5);
			add(arc(at, to, n), STEPS * 2);
		} else {
			const cubic = kind === "c" || kind === "s";
			const own = kind === "c" || kind === "q";
			const of = cubic ? "c" : "q";
			const first = own ? point(0) : mirrored(of);
			const middle = cubic ? [first, point(own ? 2 : 0)] : [first];
			to = point(n.length - 2);
			next = { of, at: middle[middle.length - 1] };
			add(bezier([at, ...middle, to]), STEPS);
		}
		handle = next;
		at = to;
	}
	const drawn = strokes.filter((stroke) => stroke.length > 1);
	return drawn.flat().every(({ x, y }) => Number.isFinite(x + y))
		? drawn
		: undefined;
}
