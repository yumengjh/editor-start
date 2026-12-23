import type { Lookup, Matrix } from "../core/geometry";
import type { BoardColor, BoardElement } from "../core/model";
import {
	GRAIN_PATH,
	GRAIN_SIZE,
	type PathPrimitive,
	type Primitive,
	paint,
} from "../core/paint";
import { fontOf } from "../core/text";

/** `ctx.roundRect()`, which Chrome has since 99. */
export function roundedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	radius: number,
) {
	if (typeof ctx.roundRect === "function") {
		ctx.roundRect(x, y, w, h, radius);
		return;
	}
	const r = Math.min(radius, w / 2, h / 2);
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

/* ------------------------------ images -------------------------------- */

interface LoadedImage {
	image: HTMLImageElement;
	state: "loading" | "ready" | "failed";
	/** Can be exported: its site allows other pages to read it. */
	readable: boolean;
}

/** Pictures of one board, loaded the first time they are drawn. */
export class ImageCache {
	private images = new Map<string, LoadedImage>();
	constructor(private readonly onLoad: () => void) {}

	get(src: string): LoadedImage {
		const known = this.images.get(src);
		if (known) return known;
		const entry: LoadedImage = {
			image: new Image(),
			state: "loading",
			readable: true,
		};
		this.images.set(src, entry);
		const load = (cors: boolean) => {
			const image = new Image();
			if (cors) image.crossOrigin = "anonymous";
			image.onload = () => {
				entry.image = image;
				entry.readable = cors;
				entry.state = "ready";
				this.onLoad();
			};
			image.onerror = () => {
				// Without permission the picture can still be shown.
				if (cors && !src.startsWith("data:")) return load(false);
				entry.state = "failed";
				this.onLoad();
			};
			image.src = src;
		};
		load(true);
		return entry;
	}

	/** Wait until these have loaded or failed. */
	async settle(sources: readonly string[]) {
		const pending = () =>
			sources.some((src) => this.get(src).state === "loading");
		const limit = Date.now() + 15000;
		while (pending() && Date.now() < limit)
			await new Promise((resolve) => setTimeout(resolve, 30));
	}
}

/* ------------------------------ drawing ------------------------------- */

export interface DrawContext {
	ctx: CanvasRenderingContext2D;
	images: ImageCache;
	/** What the color "auto" is. */
	ink: string;
	paper: string;
	dark: boolean;
	/** Board units to device pixels. */
	view: Matrix;
	/** Draw paler, from 0 to 1. */
	fade?: number;
	/** Leave out pictures that would make the canvas unreadable. */
	forExport?: boolean;
}

const paths = new WeakMap<PathPrimitive, Path2D>();
function pathOf(p: PathPrimitive): Path2D {
	let path = paths.get(p);
	if (!path) {
		path = new Path2D(p.d);
		paths.set(p, path);
	}
	return path;
}

const GRAIN_SCALE = 2;
const grains = new Map<string, HTMLCanvasElement>();
function grainPattern(ctx: CanvasRenderingContext2D, color: string) {
	let tile = grains.get(color);
	if (!tile) {
		tile = document.createElement("canvas");
		tile.width = tile.height = GRAIN_SIZE * GRAIN_SCALE;
		const c = tile.getContext("2d");
		if (c) {
			c.scale(GRAIN_SCALE, GRAIN_SCALE);
			c.fillStyle = color;
			c.fill(new Path2D(GRAIN_PATH));
		}
		if (grains.size > 40) grains.clear();
		grains.set(color, tile);
	}
	const pattern = ctx.createPattern(tile, "repeat");
	pattern?.setTransform(new DOMMatrix().scale(1 / GRAIN_SCALE));
	return pattern ?? color;
}

export function resolveColor(
	color: BoardColor,
	{ ink, paper }: Pick<DrawContext, "ink" | "paper">,
) {
	return color === "auto" ? ink : color === "auto-inverse" ? paper : color;
}

export function applyMatrix(
	ctx: CanvasRenderingContext2D,
	view: Matrix,
	matrix: Matrix,
) {
	ctx.setTransform(...view);
	ctx.transform(...matrix);
}

export function drawPrimitive(d: DrawContext, p: Primitive) {
	const { ctx } = d;
	if (p.kind === "path") {
		const path = pathOf(p);
		ctx.globalAlpha = (p.opacity ?? 1) * (d.fade ?? 1);
		// On a dark board multiplying would make the marker disappear.
		if (p.multiply && !d.dark) ctx.globalCompositeOperation = "multiply";
		if (p.fill && p.fill !== "none") {
			const color = resolveColor(p.fill, d);
			ctx.fillStyle = p.grain ? grainPattern(ctx, color) : color;
			ctx.fill(path);
		}
		if (p.stroke && p.stroke !== "none") {
			ctx.strokeStyle = resolveColor(p.stroke, d);
			ctx.lineWidth = p.width ?? 1;
			ctx.lineJoin = "round";
			ctx.lineCap = p.cap ?? "round";
			ctx.setLineDash(p.dash ? [...p.dash] : []);
			ctx.stroke(path);
		}
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = "source-over";
		return;
	}
	if (p.kind === "text") {
		ctx.font = fontOf(p.size, p.bold);
		ctx.fillStyle = resolveColor(p.color, d);
		ctx.textAlign =
			p.anchor === "start" ? "left" : p.anchor === "end" ? "right" : "center";
		ctx.textBaseline = "alphabetic";
		for (const line of p.lines) ctx.fillText(line.text, line.x, line.y);
		return;
	}
	const { image, state, readable } = d.images.get(p.src);
	ctx.save();
	ctx.beginPath();
	roundedRect(ctx, 0, 0, p.w, p.h, p.radius);
	if (state === "ready" && (readable || !d.forExport)) {
		ctx.clip();
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(image, 0, 0, p.w, p.h);
	} else {
		ctx.fillStyle = d.dark ? "#2c2c2e" : "#e9e9ee";
		ctx.fill();
		if (state === "failed") {
			ctx.strokeStyle = "#8e8e93";
			ctx.lineWidth = 2;
			const r = Math.min(p.w, p.h, 60) / 5;
			ctx.beginPath();
			ctx.moveTo(p.w / 2 - r, p.h / 2 - r);
			ctx.lineTo(p.w / 2 + r, p.h / 2 + r);
			ctx.moveTo(p.w / 2 + r, p.h / 2 - r);
			ctx.lineTo(p.w / 2 - r, p.h / 2 + r);
			ctx.stroke();
		}
	}
	ctx.restore();
}

export function drawElement(
	d: DrawContext,
	el: BoardElement,
	lookup: Lookup,
	withText = true,
) {
	const { matrix, primitives } = paint(el, lookup);
	applyMatrix(d.ctx, d.view, matrix);
	for (const p of primitives)
		if (withText || p.kind !== "text") drawPrimitive(d, p);
}
