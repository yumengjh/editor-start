/** Cutting a picture out of its background by hand. No DOM: works on bytes. */

import type { Area } from "./gif";

export interface Picture {
	width: number;
	height: number;
	rgba: Uint8ClampedArray;
}
/** What to put back to undo a step. */
interface Step {
	area: Area;
	old: Uint8Array;
}
const STEPS = 40;

/** The part of a picture that is not fully transparent; null when all of it is. */
export function visibleArea({ width, height, rgba }: Picture): Area | null {
	let left = width;
	let right = -1;
	let top = -1;
	let bottom = -1;
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			// Leftovers nobody sees do not count.
			if (rgba[(y * width + x) * 4 + 3] < 8) continue;
			if (top < 0) top = y;
			bottom = y;
			if (x < left) left = x;
			if (x > right) right = x;
		}
	return right < 0
		? null
		: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** What is kept of a picture (255) and what is cut away (0), with undo. */
export class Cutout {
	readonly mask: Uint8Array;
	private steps: Step[] = [];
	private stroke: { mask: Uint8Array; area: Area | null } | null = null;

	constructor(readonly picture: Picture) {
		this.mask = new Uint8Array(picture.width * picture.height).fill(255);
	}

	get canUndo() {
		return this.steps.length > 0;
	}
	/** Whether anything is cut away. */
	get used() {
		return this.mask.some((value) => value !== 255);
	}

	private keep(area: Area, from: Uint8Array) {
		const { width } = this.picture;
		const old = new Uint8Array(area.width * area.height);
		for (let y = 0; y < area.height; y++) {
			const row = (y + area.y) * width + area.x;
			old.set(from.subarray(row, row + area.width), y * area.width);
		}
		this.steps.push({ area, old });
		if (this.steps.length > STEPS) this.steps.shift();
	}

	/** Returns the area that changed. */
	undo(): Area | null {
		const step = this.steps.pop();
		if (!step) return null;
		const { area, old } = step;
		for (let y = 0; y < area.height; y++)
			this.mask.set(
				old.subarray(y * area.width, (y + 1) * area.width),
				(y + area.y) * this.picture.width + area.x,
			);
		return area;
	}

	/**
	 * Cut away the dots around a point that are connected and alike in color.
	 * `tolerance` goes from 0 (the same color) to 100 (any).
	 */
	remove(x: number, y: number, tolerance: number): Area | null {
		const { width, height, rgba } = this.picture;
		x = Math.floor(x);
		y = Math.floor(y);
		if (x < 0 || y < 0 || x >= width || y >= height) return null;
		const { mask } = this;
		const start = y * width + x;
		if (!mask[start]) return null;
		const [r, g, b, a] = rgba.subarray(start * 4, start * 4 + 4);
		// Greens weigh more than reds and blues, as in the eye.
		const limit = (tolerance / 100) ** 2 * 9 * 255 * 255;
		const alike = (i: number) => {
			const at = i * 4;
			if (rgba[at + 3] < 8 || a < 8) return rgba[at + 3] < 8 && a < 8;
			const dr = rgba[at] - r;
			const dg = rgba[at + 1] - g;
			const db = rgba[at + 2] - b;
			return 3 * dr * dr + 4 * dg * dg + 2 * db * db <= limit;
		};
		const before = mask.slice();
		let left = x;
		let right = x;
		let top = y;
		let bottom = y;
		const todo = [start];
		mask[start] = 0;
		while (todo.length) {
			const i = todo.pop() as number;
			const u = i % width;
			const v = (i - u) / width;
			if (u < left) left = u;
			if (u > right) right = u;
			if (v < top) top = v;
			if (v > bottom) bottom = v;
			const visit = (j: number) => {
				if (!mask[j] || !alike(j)) return;
				mask[j] = 0;
				todo.push(j);
			};
			if (u > 0) visit(i - 1);
			if (u < width - 1) visit(i + 1);
			if (v > 0) visit(i - width);
			if (v < height - 1) visit(i + width);
		}
		const area = {
			x: left,
			y: top,
			width: right - left + 1,
			height: bottom - top + 1,
		};
		this.keep(area, before);
		return area;
	}

	/** Rub from one point to the next, `value` 0 to cut away and 255 to bring back. */
	rub(
		from: { x: number; y: number },
		to: { x: number; y: number },
		radius: number,
		value: 0 | 255,
	): Area | null {
		const { width, height } = this.picture;
		this.stroke ??= { mask: this.mask.slice(), area: null };
		const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius));
		const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
		const x1 = Math.min(width, Math.ceil(Math.max(from.x, to.x) + radius) + 1);
		const y1 = Math.min(height, Math.ceil(Math.max(from.y, to.y) + radius) + 1);
		if (x1 <= x0 || y1 <= y0) return null;
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const long = dx * dx + dy * dy;
		for (let y = y0; y < y1; y++)
			for (let x = x0; x < x1; x++) {
				const px = x + 0.5 - from.x;
				const py = y + 0.5 - from.y;
				const t = long
					? Math.min(1, Math.max(0, (px * dx + py * dy) / long))
					: 0;
				if (Math.hypot(px - t * dx, py - t * dy) <= radius)
					this.mask[y * width + x] = value;
			}
		const area = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
		const drawn = this.stroke.area;
		this.stroke.area = drawn ? union(drawn, area) : area;
		return area;
	}

	/** The finger is up: the whole stroke is one step. */
	endRub() {
		const stroke = this.stroke;
		this.stroke = null;
		if (stroke?.area) this.keep(stroke.area, stroke.mask);
	}

	/** Take what someone else cut out: the alpha of a picture of the same size. */
	apply(alpha: Uint8ClampedArray): Area {
		const { width, height } = this.picture;
		const area = { x: 0, y: 0, width, height };
		this.keep(area, this.mask);
		for (let i = 0; i < this.mask.length; i++) this.mask[i] = alpha[i * 4 + 3];
		return area;
	}

	/**
	 * The picture with its cut-out, for an area that changed and the dots around
	 * it. The edge fades over a dot to the inside, so that it is not jagged and
	 * shows no old background.
	 */
	paint(area: Area): { area: Area; rgba: Uint8ClampedArray<ArrayBuffer> } {
		const { width, height, rgba } = this.picture;
		const { mask } = this;
		// A dot's edge depends on its neighbours.
		const x0 = Math.max(0, area.x - 1);
		const y0 = Math.max(0, area.y - 1);
		const x1 = Math.min(width, area.x + area.width + 1);
		const y1 = Math.min(height, area.y + area.height + 1);
		const out = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
		let to = 0;
		for (let y = y0; y < y1; y++)
			for (let x = x0; x < x1; x++) {
				const i = y * width + x;
				let kept = mask[i];
				if (kept) {
					let sum = 0;
					for (let v = -1; v <= 1; v++)
						for (let u = -1; u <= 1; u++) {
							const nx = Math.min(width - 1, Math.max(0, x + u));
							const ny = Math.min(height - 1, Math.max(0, y + v));
							sum += mask[ny * width + nx];
						}
					kept = Math.min(kept, sum / 9);
				}
				const at = i * 4;
				out[to++] = rgba[at];
				out[to++] = rgba[at + 1];
				out[to++] = rgba[at + 2];
				out[to++] = (rgba[at + 3] * kept) / 255;
			}
		return {
			area: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
			rgba: out,
		};
	}
}

export function union(a: Area, b: Area): Area {
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return {
		x,
		y,
		width: Math.max(a.x + a.width, b.x + b.width) - x,
		height: Math.max(a.y + a.height, b.y + b.height) - y,
	};
}
