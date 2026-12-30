import { distance, type Point } from "../core/geometry";
import { type InkElement, type InkTool, newId } from "../core/model";
import { type PathPrimitive, paintInk } from "../core/paint";
import { type InkPoint, packPoints, thinPoints } from "../core/points";

/** Strokes are kept in whole numbers of a unit that is fine at their zoom. */
const inkUnit = (z: number) =>
	8 * 2 ** Math.min(5, Math.max(0, Math.ceil(Math.log2(z))));

export interface StrokeStart {
	tool: InkTool;
	color: string;
	size: number;
	/** Where a press is, in screen pixels. */
	at(e: PointerEvent): Point;
	/** From there to the units the stroke is kept in. */
	toBoard(at: Point): Point;
	/** Screen pixels to one of those units. */
	zoom: number;
}

/** A stroke from the moment the pen touches: the board and the page draw alike. */
export class Stroke {
	private readonly points: InkPoint[] = [];
	/** How many of the ink's units make a board unit. */
	readonly unit: number;
	/** Mice and fingers have no pressure: a faster line gets thinner instead. */
	private readonly real: boolean;
	private last: Point;
	private time: number;
	private pressure: number;

	constructor(
		private readonly start: StrokeStart,
		down: PointerEvent,
	) {
		this.unit = inkUnit(start.zoom);
		this.real = down.pointerType === "pen" && down.pressure > 0;
		this.last = start.at(down);
		this.time = down.timeStamp;
		this.pressure = this.real ? down.pressure : 0.55;
		this.add(this.last, down);
	}

	private add(at: Point, e: PointerEvent, exact = false) {
		const { points } = this;
		const raw = this.start.toBoard(at);
		const previous = points[points.length - 1];
		const steady = exact || !previous ? 1 : 0.6;
		const x = previous ? previous.x + (raw.x - previous.x) * steady : raw.x;
		const y = previous ? previous.y + (raw.y - previous.y) * steady : raw.y;
		if (this.real)
			this.pressure += ((e.pressure || this.pressure) - this.pressure) * 0.5;
		else if (this.start.tool !== "marker") {
			const speed =
				distance(at, this.last) / Math.max(1, e.timeStamp - this.time);
			const goal = Math.min(0.72, Math.max(0.36, 0.7 - speed * 0.13));
			this.pressure += (goal - this.pressure) * 0.12;
		}
		this.last = at;
		this.time = e.timeStamp;
		points.push({ x, y, p: this.pressure });
	}

	move(e: PointerEvent) {
		const events = e.getCoalescedEvents?.() ?? [];
		for (const event of events.length ? events : [e])
			this.add(this.start.at(event), event);
	}

	/** The finger is lifted: the end is where it was, not where it lagged. */
	end(e: PointerEvent) {
		if (this.points.length > 1) this.add(this.start.at(e), e, true);
	}

	/** What to draw now, in the units it will be kept in: so the pencil's texture stays the same. */
	paint(): PathPrimitive {
		const { tool, color, size } = this.start;
		const { unit } = this;
		return paintInk(
			{ tool, color, size: size * unit },
			this.points.map((p) => ({ x: p.x * unit, y: p.y * unit, p: p.p })),
		);
	}

	element(): InkElement {
		const { tool, color, size, zoom } = this.start;
		const { unit } = this;
		const kept = thinPoints(this.points, 0.2 / zoom, 9 / zoom);
		const xs = kept.map((p) => p.x);
		const ys = kept.map((p) => p.y);
		const x = Math.min(...xs) - size / 2;
		const y = Math.min(...ys) - size / 2;
		const w = Math.max(...xs) + size / 2 - x;
		const h = Math.max(...ys) + size / 2 - y;
		return {
			id: newId(),
			type: "ink",
			tool,
			color,
			x,
			y,
			w,
			h,
			size: size * unit,
			nw: w * unit,
			nh: h * unit,
			points: packPoints(
				kept.map((p) => ({ x: (p.x - x) * unit, y: (p.y - y) * unit, p: p.p })),
			),
		};
	}
}
