/** A card: where it would like to be, and how much room it takes. */
export interface Body {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Those one above the other, also by way of a third. */
function columnsOf(bodies: readonly Body[], gap: number): number[][] {
	const columns: number[][] = [];
	let right = Number.NEGATIVE_INFINITY;
	for (const i of bodies
		.map((_, i) => i)
		.sort((a, b) => bodies[a].left - bodies[b].left)) {
		const { left, width } = bodies[i];
		if (left < right + gap) columns[columns.length - 1].push(i);
		else columns.push([i]);
		right = Math.max(right, left + width);
	}
	return columns;
}

/**
 * Where they are when none may cover another. The one in the hand stays where
 * it is held, else the current one at its change; the others are pushed up or
 * down, no further than needed, and keep their order. Nothing is remembered:
 * with room again, each is back at its place.
 */
export function squeeze(
	bodies: readonly Body[],
	{
		held = -1,
		current = -1,
		start,
		gap,
	}: { held?: number; current?: number; start: number; gap: number },
): number[] {
	const tops = bodies.map(({ top }) => top);
	const middle = (i: number) => bodies[i].top + bodies[i].height / 2;
	const beside = (i: number) => (other: number) =>
		bodies[i].left < bodies[other].left + bodies[other].width + gap &&
		bodies[other].left < bodies[i].left + bodies[i].width + gap;
	const under = (i: number, those: number[]) =>
		those
			.filter(beside(i))
			.map((other) => tops[other] + bodies[other].height + gap);
	const over = (i: number, those: number[]) =>
		those
			.filter(beside(i))
			.map((other) => tops[other] - bodies[i].height - gap);
	for (const column of columnsOf(bodies, gap)) {
		column.sort((a, b) => bodies[a].top - bodies[b].top || a - b);
		const inHand = column.includes(held);
		const fixed = inHand
			? held
			: column.includes(current)
				? current
				: column[0];
		const at = column.indexOf(fixed);
		const isAbove = (i: number, order: number) =>
			inHand ? middle(i) < middle(fixed) : order < at;
		const above = column.filter((i, n) => i !== fixed && isAbove(i, n));
		const below = column.filter((i, n) => i !== fixed && !isAbove(i, n));
		const lift = () => {
			const done = [fixed];
			let fits = true;
			for (const i of [...above].reverse()) {
				tops[i] = Math.min(bodies[i].top, ...over(i, done));
				if (tops[i] < Math.min(start, bodies[i].top)) fits = false;
				done.push(i);
			}
			return fits;
		};
		// No room left above the one in the hand: they go below it, the nearest first.
		while (!lift() && inHand) below.unshift(above.pop() ?? fixed);
		const done = [...above, fixed];
		if (!inHand)
			for (const [n, i] of done.entries())
				tops[i] = Math.max(
					tops[i],
					Math.min(start, bodies[i].top),
					...under(i, done.slice(0, n)),
				);
		for (const i of below) {
			tops[i] = Math.max(bodies[i].top, ...under(i, done));
			done.push(i);
		}
	}
	return tops;
}

/** So far at once it is pushed by something that touches it, and goes along with it. */
const NEAR = 24;
const STIFF = 420;
const DAMP = 34;

/** One number on its way to where it should be, by a spring; pushed a little it goes along at once. */
export class Slide {
	private off = 0;
	private speed = 0;
	private to: number;

	constructor(to: number) {
		this.to = to;
	}

	get at() {
		return this.to + this.off;
	}

	aim(to: number, atOnce: boolean) {
		if (atOnce) this.off = this.speed = 0;
		else if (Math.abs(to - this.to) > NEAR) this.off += this.to - to;
		this.to = to;
	}

	/** Goes on for so many milliseconds; false once it is there. */
	step(ms: number): boolean {
		const parts = Math.max(1, Math.ceil(ms / 8));
		const dt = ms / parts / 1000;
		for (let i = 0; i < parts; i++) {
			this.speed += (-STIFF * this.off - DAMP * this.speed) * dt;
			this.off += this.speed * dt;
		}
		if (Math.abs(this.off) > 0.3 || Math.abs(this.speed) > 8) return true;
		this.off = this.speed = 0;
		return false;
	}
}
