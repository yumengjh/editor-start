/**
 * What each element looks like, as a short list of primitives. The canvas and
 * the SVG export both draw these, so the two always agree.
 */
import {
	type LineShape,
	type Lookup,
	lineShape,
	type Matrix,
	type Point,
} from "./geometry";
import { centerLine, insideOf, pointsOf, strokeOutline } from "./ink";
import type {
	BoardColor,
	BoardElement,
	BoxElement,
	InkElement,
	LineElement,
	TextualElement,
} from "./model";
import { roundedRect, shapePath } from "./shapes";
import { LINE_HEIGHT, layoutText } from "./text";

export interface PathPrimitive {
	kind: "path";
	d: string;
	fill?: BoardColor;
	stroke?: BoardColor;
	width?: number;
	dash?: readonly number[];
	cap?: "round" | "butt";
	opacity?: number;
	/** Pencil texture. */
	grain?: boolean;
	/** Drawn like a highlighter: what is below stays readable. */
	multiply?: boolean;
}
export interface TextPrimitive {
	kind: "text";
	lines: readonly { text: string; x: number; y: number }[];
	size: number;
	bold: boolean;
	color: BoardColor;
	anchor: "start" | "middle" | "end";
}
export interface ImagePrimitive {
	kind: "image";
	src: string;
	w: number;
	h: number;
	radius: number;
	alt?: string;
}
export type Primitive = PathPrimitive | TextPrimitive | ImagePrimitive;

export interface Painting {
	matrix: Matrix;
	primitives: readonly Primitive[];
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Element space (origin at its top left corner) to board space. */
export function matrixOf(el: BoxElement, sx = 1, sy = 1): Matrix {
	const angle = ((el.rotation ?? 0) * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const cx = el.w / 2;
	const cy = el.h / 2;
	return [
		cos * sx,
		sin * sx,
		-sin * sy,
		cos * sy,
		el.x + cx - cos * cx + sin * cy,
		el.y + cy - sin * cx - cos * cy,
	];
}

function luminance(hex: string): number {
	const full =
		hex.length === 4
			? [...hex.slice(1)].map((c) => c + c).join("")
			: hex.slice(1, 7);
	const n = Number.parseInt(full, 16);
	return (
		(0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
	);
}

export const DARK_TEXT = "#1c1c1e";
export const LIGHT_TEXT = "#ffffff";

export function textColorOf(el: TextualElement): BoardColor {
	if (el.textColor) return el.textColor;
	if (el.type === "text" || el.fill === "none") return "auto";
	if (el.fill === "auto") return "auto-inverse";
	return luminance(el.fill) > 0.62 ? DARK_TEXT : LIGHT_TEXT;
}

function paintText(el: TextualElement): TextPrimitive | null {
	if (!el.text) return null;
	const layout = layoutText(el);
	const align = el.align ?? (el.type === "shape" ? "center" : "left");
	const x =
		layout.area.x +
		(align === "left"
			? 0
			: align === "right"
				? layout.area.w
				: layout.area.w / 2);
	const step = layout.fontSize * LINE_HEIGHT;
	return {
		kind: "text",
		size: layout.fontSize,
		bold: el.bold ?? false,
		color: textColorOf(el),
		anchor: align === "left" ? "start" : align === "right" ? "end" : "middle",
		lines: layout.lines
			.map((text, i) => ({
				text: text.trimEnd(),
				x,
				// Alphabetic baseline of a line centred in its line height.
				y: layout.top + step * i + step / 2 + layout.fontSize * 0.35,
			}))
			.filter((line) => line.text),
	};
}

export function paintInk(
	el: Pick<InkElement, "tool" | "color" | "size">,
	points: Parameters<typeof strokeOutline>[0],
): PathPrimitive {
	if (el.tool === "marker")
		return {
			kind: "path",
			d: centerLine(points),
			stroke: el.color,
			width: el.size,
			cap: "butt",
			opacity: 0.45,
			multiply: true,
		};
	return {
		kind: "path",
		d: strokeOutline(points, el.tool, el.size),
		fill: el.color,
		...(el.tool === "pencil" ? { grain: true, opacity: 0.85 } : {}),
	};
}

const dashOf = (width: number) => [width * 2 + 4, width * 1.5 + 4];

function paintBox(el: BoxElement): Painting {
	const matrix = matrixOf(el);
	switch (el.type) {
		case "ink":
			return {
				matrix: matrixOf(el, el.w / el.nw, el.h / el.nh),
				primitives: [
					...(el.fill && el.fill !== "none"
						? [
								{
									kind: "path" as const,
									d: insideOf(pointsOf(el)),
									fill: el.fill,
								},
							]
						: []),
					...(el.color === "none" ? [] : [paintInk(el, pointsOf(el))]),
				],
			};
		case "image":
			return {
				matrix,
				primitives: [
					{
						kind: "image",
						src: el.src,
						w: el.w,
						h: el.h,
						radius: Math.min(10, el.w * 0.04, el.h * 0.04),
						alt: el.alt,
					},
				],
			};
		case "text": {
			const text = paintText(el);
			return { matrix, primitives: text ? [text] : [] };
		}
		case "sticky": {
			const text = paintText(el);
			// A few faint layers make a soft shadow without a blur.
			const shadow = [1, 2, 3.2, 4.6, 6.2, 8, 10].map(
				(spread): PathPrimitive => ({
					kind: "path",
					d: roundedRect(
						-spread * 0.6,
						spread * 0.4,
						el.w + spread * 1.2,
						el.h + spread,
						6 + spread,
					),
					fill: "#000000",
					opacity: 0.018,
				}),
			);
			return {
				matrix,
				primitives: [
					...shadow,
					{ kind: "path", d: roundedRect(0, 0, el.w, el.h, 6), fill: el.fill },
					...(text ? [text] : []),
				],
			};
		}
		case "shape": {
			const text = paintText(el);
			const outlined = el.stroke !== "none" && el.strokeWidth > 0;
			return {
				matrix,
				primitives: [
					{
						kind: "path",
						d: shapePath(el.kind, el.w, el.h),
						fill: el.fill,
						...(outlined
							? {
									stroke: el.stroke,
									width: el.strokeWidth,
									cap: "round" as const,
									dash: el.dash ? dashOf(el.strokeWidth) : undefined,
								}
							: {}),
					},
					...(text ? [text] : []),
				],
			};
		}
	}
}

function arrowHead(tip: Point, from: Point, size: number): string {
	const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
	const wing = (turn: number) => {
		const a = angle + Math.PI + turn;
		const x = tip.x + Math.cos(a) * size;
		const y = tip.y + Math.sin(a) * size;
		return `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
	};
	return `M${wing(0.5)}L${Math.round(tip.x * 100) / 100} ${Math.round(tip.y * 100) / 100}L${wing(-0.5)}`;
}

export function linePath(line: LineElement, s: LineShape): string {
	const p = (point: Point) =>
		`${Math.round(point.x * 100) / 100} ${Math.round(point.y * 100) / 100}`;
	return line.route === "straight"
		? `M${p(s.a)}L${p(s.b)}`
		: `M${p(s.a)}C${p(s.c1)} ${p(s.c2)} ${p(s.b)}`;
}

function paintLine(line: LineElement, lookup: Lookup): Painting {
	const s = lineShape(line, lookup);
	const base = {
		kind: "path" as const,
		stroke: line.color,
		width: line.strokeWidth,
		cap: "round" as const,
	};
	const primitives: PathPrimitive[] = [
		{
			...base,
			d: linePath(line, s),
			dash: line.dash ? dashOf(line.strokeWidth) : undefined,
		},
	];
	const head = 7 + line.strokeWidth * 2.6;
	if (line.arrowEnd)
		primitives.push({ ...base, d: arrowHead(s.b, s.c2, head) });
	if (line.arrowStart)
		primitives.push({ ...base, d: arrowHead(s.a, s.c1, head) });
	return { matrix: IDENTITY, primitives };
}

const paintings = new WeakMap<BoxElement, Painting>();

export function paint(el: BoardElement, lookup: Lookup): Painting {
	// A line depends on what it is attached to, so it is not kept.
	if (el.type === "line") return paintLine(el, lookup);
	let painting = paintings.get(el);
	if (!painting) {
		painting = paintBox(el);
		paintings.set(el, painting);
	}
	return painting;
}

/* ------------------------------ pencil -------------------------------- */

/** Size of the repeating pencil texture, in the units of the stroke. */
export const GRAIN_SIZE = 96;

/** The texture: a filled square with small holes, always the same ones. */
export const GRAIN_PATH = (() => {
	let seed = 7;
	const random = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	let d = `M0 0H${GRAIN_SIZE}V${GRAIN_SIZE}H0Z`;
	for (let i = 0; i < 210; i++) {
		const size = 1 + random() * 3.4;
		const x = Math.round(random() * (GRAIN_SIZE - size) * 10) / 10;
		const y = Math.round(random() * (GRAIN_SIZE - size) * 10) / 10;
		const s = Math.round(size * 10) / 10;
		d += `M${x} ${y}v${s}h${s}v${-s}Z`;
	}
	return d;
})();
