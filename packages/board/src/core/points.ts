/** A point of a stroke; `p` is the pen pressure from 0 to 1. */
export interface InkPoint {
	x: number;
	y: number;
	p: number;
}

const ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const VALUES = new Map([...ALPHABET].map((char, i) => [char, i]));
/** Pressure is stored in this many steps. */
const PRESSURE = 60;

/** Variable-length numbers, as in source maps: small steps take one character. */
function push(out: string[], value: number) {
	let rest = value < 0 ? (-value << 1) | 1 : value << 1;
	do {
		let digit = rest & 31;
		rest >>>= 5;
		if (rest) digit |= 32;
		out.push(ALPHABET[digit]);
	} while (rest);
}

/**
 * Points as text: the steps between them in whole units, about five
 * characters a point. JSON arrays would take four times as much.
 */
export function packPoints(points: readonly InkPoint[]): string {
	const out: string[] = [];
	let x = 0;
	let y = 0;
	let p = 0;
	for (const point of points) {
		const nx = Math.round(point.x);
		const ny = Math.round(point.y);
		const np = Math.round(point.p * PRESSURE);
		push(out, nx - x);
		push(out, ny - y);
		push(out, np - p);
		x = nx;
		y = ny;
		p = np;
	}
	return out.join("");
}

/** The reverse of `packPoints`. Stops at the first character it cannot read. */
export function unpackPoints(text: string): InkPoint[] {
	const out: InkPoint[] = [];
	const step = [0, 0, 0];
	const sum = [0, 0, 0];
	let field = 0;
	let value = 0;
	let shift = 0;
	for (const char of text) {
		const digit = VALUES.get(char);
		if (digit === undefined || shift > 25) break;
		value |= (digit & 31) << shift;
		if (digit & 32) {
			shift += 5;
			continue;
		}
		step[field] = value & 1 ? -(value >>> 1) : value >>> 1;
		value = 0;
		shift = 0;
		if (++field < 3) continue;
		field = 0;
		for (let i = 0; i < 3; i++) sum[i] += step[i];
		out.push({
			x: sum[0],
			y: sum[1],
			p: Math.min(1, Math.max(0, sum[2] / PRESSURE)),
		});
	}
	return out;
}

/**
 * Drop the points a stroke does not need: those within `tolerance` of a
 * straight line, as long as the gaps stay under `gap` (the curve through the
 * points rounds corners by a share of the gap).
 */
export function thinPoints(
	points: readonly InkPoint[],
	tolerance: number,
	gap: number,
): InkPoint[] {
	if (points.length < 3) return [...points];
	const out = [points[0]];
	let from = 0;
	for (let i = 2; i < points.length; i++) {
		const a = points[from];
		const b = points[i];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const length = Math.hypot(dx, dy);
		let keep = length > gap;
		for (let j = from + 1; j < i && !keep; j++) {
			const c = points[j];
			const off = length
				? Math.abs((c.x - a.x) * dy - (c.y - a.y) * dx) / length
				: Math.hypot(c.x - a.x, c.y - a.y);
			// A stroke that turns back on itself stays near the line too.
			const along = (c.x - a.x) * dx + (c.y - a.y) * dy;
			keep =
				off > tolerance ||
				along < 0 ||
				along > length * length ||
				Math.abs(c.p - (a.p + b.p) / 2) > 0.12;
		}
		if (keep) {
			from = i - 1;
			out.push(points[from]);
		}
	}
	out.push(points[points.length - 1]);
	return out;
}
