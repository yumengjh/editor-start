/**
 * A small SVG as strokes of the pen, each with its color and what is in it. Of
 * SVG it knows what models write: shapes, paths, groups, `use`, transforms, and
 * a gradient as one color. It is read without the DOM, and what is not closed or
 * not known is passed over: half a flower is better than none.
 */
import type { Point } from "./geometry";
import type { BoardColor } from "./model";
import { pathPoints } from "./path";

export interface PictureStroke {
	points: Point[];
	/** `"none"`: only what is in it is seen. */
	color: BoardColor;
	fill?: BoardColor;
	/** Of the stroke, in the units of the points. */
	width: number;
}

interface Node {
	name: string;
	own: Record<string, string>;
	children: Node[];
}

const TAG =
	/<!--[\s\S]*?-->|<(\/?)([a-z][\w:]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>/gi;
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const SHAPES = new Set([
	"path",
	"circle",
	"ellipse",
	"rect",
	"line",
	"polyline",
	"polygon",
	"use",
	"stop",
]);

function read(svg: string): Node {
	const root: Node = { name: "", own: {}, children: [] };
	const open = [root];
	for (const [, close, name, rest] of svg.matchAll(TAG)) {
		if (!name) continue;
		const tag = name.toLowerCase();
		if (close) {
			const at = open.map((node) => node.name).lastIndexOf(tag);
			if (at > 0) open.length = at;
			continue;
		}
		const own: Record<string, string> = {};
		for (const [, key, a, b] of rest.matchAll(ATTRIBUTE)) own[key] = a ?? b;
		for (const each of (own.style ?? "").split(";")) {
			const at = each.indexOf(":");
			if (at > 0) own[each.slice(0, at).trim()] = each.slice(at + 1).trim();
		}
		const node = { name: tag, own, children: [] };
		open[open.length - 1].children.push(node);
		// What is a shape holds none, also where nobody closed it.
		if (!SHAPES.has(tag) && !/\/\s*$/.test(rest)) open.push(node);
	}
	return root;
}

/* --------------------------------- colors -------------------------------- */

const NAMES: Record<string, string> = {
	aqua: "00ffff",
	beige: "f5f5dc",
	brown: "a52a2a",
	chocolate: "d2691e",
	coral: "ff7f50",
	crimson: "dc143c",
	cyan: "00ffff",
	darkblue: "00008b",
	darkgreen: "006400",
	darkorange: "ff8c00",
	darkred: "8b0000",
	deeppink: "ff1493",
	forestgreen: "228b22",
	gold: "ffd700",
	goldenrod: "daa520",
	hotpink: "ff69b4",
	indigo: "4b0082",
	ivory: "fffff0",
	khaki: "f0e68c",
	lavender: "e6e6fa",
	lightblue: "add8e6",
	lightgreen: "90ee90",
	lightpink: "ffb6c1",
	lightyellow: "ffffe0",
	lime: "00ff00",
	limegreen: "32cd32",
	magenta: "ff00ff",
	maroon: "800000",
	mediumseagreen: "3cb371",
	mistyrose: "ffe4e1",
	moccasin: "ffe4b5",
	navy: "000080",
	olive: "808000",
	olivedrab: "6b8e23",
	orangered: "ff4500",
	orchid: "da70d6",
	palegreen: "98fb98",
	peachpuff: "ffdab9",
	peru: "cd853f",
	plum: "dda0dd",
	royalblue: "4169e1",
	saddlebrown: "8b4513",
	salmon: "fa8072",
	seagreen: "2e8b57",
	sienna: "a0522d",
	skyblue: "87ceeb",
	steelblue: "4682b4",
	tan: "d2b48c",
	teal: "008080",
	tomato: "ff6347",
	turquoise: "40e0d0",
	violet: "ee82ee",
	wheat: "f5deb3",
	white: "ffffff",
	yellowgreen: "9acd32",
};
const byte = (value: number) =>
	Math.round(Math.min(255, Math.max(0, value)))
		.toString(16)
		.padStart(2, "0");

/** Undefined for one that is not known. `usual`: names that have another here. */
function colorOf(
	said: string,
	alpha: number,
	usual: Readonly<Record<string, BoardColor>>,
): BoardColor | undefined {
	const text = said.trim().toLowerCase();
	if (text === "none" || text === "transparent" || alpha <= 0) return "none";
	let hex: string | undefined;
	const short = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
	if (short)
		hex = short.length < 6 ? short.replace(/./g, (each) => each + each) : short;
	const [, kind, inside] = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(text) ?? [];
	const n = (inside ?? "").match(/-?[\d.]+%?/g) ?? [];
	if (n.length >= 3) {
		const value = (i: number, whole: number) =>
			Number.parseFloat(n[i]) * (n[i].endsWith("%") ? whole / 100 : 1) || 0;
		if (kind === "rgb")
			hex = [0, 1, 2].map((i) => byte(value(i, 255))).join("");
		else {
			const [turn, s, l] = [value(0, 360), value(1, 1), value(2, 1)];
			const most = s * Math.min(l, 1 - l);
			hex = [0, 8, 4]
				.map((i) => {
					const k = (((i + turn / 30) % 12) + 12) % 12;
					return byte(
						255 * (l - most * Math.max(-1, Math.min(k - 3, 9 - k, 1))),
					);
				})
				.join("");
		}
		if (n[3]) hex += byte(255 * value(3, 1));
	}
	if (!hex) {
		const own = usual[text];
		// That of the text, which is light on a dark page.
		if (text === "currentcolor" || own === "auto") return "auto";
		hex = own?.slice(1) ?? NAMES[text];
	}
	if (!hex) return undefined;
	const whole = hex.length === 8 ? Number.parseInt(hex.slice(6), 16) / 255 : 1;
	const seen = whole * alpha;
	const rgb = hex.slice(0, 6);
	if (rgb === "000000" && seen > 0.9) return "auto";
	return `#${rgb}${seen > 0.99 ? "" : byte(seen * 255)}`;
}

/* ------------------------------- transforms ------------------------------ */

type Matrix = readonly [number, number, number, number, number, number];
const STILL: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, k: Matrix): Matrix => [
	m[0] * k[0] + m[2] * k[1],
	m[1] * k[0] + m[3] * k[1],
	m[0] * k[2] + m[2] * k[3],
	m[1] * k[2] + m[3] * k[3],
	m[0] * k[4] + m[2] * k[5] + m[4],
	m[1] * k[4] + m[3] * k[5] + m[5],
];
const numbers = (text = "") =>
	(text.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

function transformOf(text = ""): Matrix {
	let all = STILL;
	for (const [, name, inside] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
		const [a = 0, b, c, ...rest] = numbers(inside);
		const turn = (a * Math.PI) / 180;
		const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
		if (name === "translate") all = times(all, [1, 0, 0, 1, a, b ?? 0]);
		else if (name === "scale") all = times(all, [a, 0, 0, b ?? a, 0, 0]);
		else if (name === "skewX")
			all = times(all, [1, 0, Math.tan(turn), 1, 0, 0]);
		else if (name === "skewY")
			all = times(all, [1, Math.tan(turn), 0, 1, 0, 0]);
		else if (name === "matrix" && rest.length === 3)
			all = times(all, [a, b ?? 0, c ?? 0, rest[0], rest[1], rest[2]]);
		else if (name === "rotate") {
			const [x, y] = [b ?? 0, c ?? 0];
			all = times(all, [1, 0, 0, 1, x, y]);
			all = times(all, [cos, sin, -sin, cos, 0, 0]);
			all = times(all, [1, 0, 0, 1, -x, -y]);
		}
	}
	return all;
}

/* --------------------------------- shapes -------------------------------- */

/** As a path, which is what a shape is. */
function pathOf({ name, own }: Node): string | undefined {
	const n = (key: string) => Number.parseFloat(own[key]) || 0;
	switch (name) {
		case "path":
			return own.d;
		case "circle":
		case "ellipse": {
			const rx = n(name === "circle" ? "r" : "rx") || n("ry");
			const ry = name === "circle" ? rx : n("ry") || rx;
			const [x, y] = [n("cx"), n("cy")];
			if (rx <= 0 || ry <= 0) return undefined;
			return `M${x - rx} ${y}A${rx} ${ry} 0 1 1 ${x + rx} ${y}A${rx} ${ry} 0 1 1 ${x - rx} ${y}Z`;
		}
		case "rect": {
			const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
			if (w <= 0 || h <= 0) return undefined;
			const r = Math.min(n("rx") || n("ry"), w / 2, h / 2);
			if (!r) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
			const to = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
			return `M${x + r} ${y}H${x + w - r}${to(r, r)}V${y + h - r}${to(-r, r)}H${x + r}${to(-r, -r)}V${y + r}${to(r, -r)}Z`;
		}
		case "line":
			return `M${n("x1")} ${n("y1")}L${n("x2")} ${n("y2")}`;
		case "polyline":
		case "polygon": {
			const all = numbers(own.points);
			if (all.length < 4) return undefined;
			const even = all.slice(0, all.length - (all.length % 2));
			return `M${even.join(" ")}${name === "polygon" ? "Z" : ""}`;
		}
	}
	return undefined;
}

/** What is laid under all of it: here that is the page, with words on it. */
const isPaper = ({ name, own }: Node, [w = 100, h = 100]: number[]) =>
	name === "rect" &&
	!own.transform &&
	Number.parseFloat(own.width) >= (own.width?.endsWith("%") ? 100 : w) &&
	Number.parseFloat(own.height) >= (own.height?.endsWith("%") ? 100 : h);

/** What is not drawn where it stands. */
const ASIDE = new Set([
	"defs",
	"symbol",
	"clippath",
	"mask",
	"pattern",
	"marker",
	"lineargradient",
	"radialgradient",
	"filter",
	"text",
	"title",
	"desc",
	"style",
	"script",
]);
const PASSED_ON = [
	"fill",
	"stroke",
	"stroke-width",
	"fill-opacity",
	"stroke-opacity",
];
const MOST = 160;

/**
 * Text: what is wrong with it. `color`: for what says none of its own;
 * `names`: what those of the colors here are.
 */
export function pictureOf(
	svg: string,
	color: BoardColor,
	names: Readonly<Record<string, BoardColor>> = {},
): PictureStroke[] | string {
	const root = read(svg);
	const byId = new Map<string, Node>();
	const collect = (node: Node) => {
		if (node.own.id) byId.set(node.own.id, node);
		node.children.forEach(collect);
	};
	collect(root);
	const strokes: PictureStroke[] = [];
	const [, , ...sheet] = numbers(
		root.children.find(({ name }) => name === "svg")?.own.viewBox,
	);
	let bad: string | undefined;

	const paintOf = (said: string | undefined, alpha: number) => {
		if (said === undefined) return undefined;
		const id = /url\(\s*['"]?#([^'")]+)/.exec(said)?.[1];
		if (!id) return colorOf(said, alpha, names) ?? color;
		// The one in the middle of a gradient.
		const stops = byId.get(id)?.children.filter(({ name }) => name === "stop");
		const stop = stops?.[stops.length >> 1]?.own["stop-color"];
		return (stop && colorOf(stop, alpha, names)) || color;
	};

	const walk = (
		node: Node,
		above: Record<string, string>,
		matrix: Matrix,
		seen: number,
		depth: number,
	) => {
		if (depth > 24 || strokes.length > MOST) return;
		const { name, own } = node;
		if (own.display === "none" || own.visibility === "hidden") return;
		const look = { ...above };
		for (const key of PASSED_ON)
			if (own[key] !== undefined && own[key] !== "inherit")
				look[key] = own[key];
		const part = (text: string | undefined) => {
			const value = Number.parseFloat(text ?? "1");
			if (!Number.isFinite(value)) return 1;
			return text?.trim().endsWith("%") ? value / 100 : value;
		};
		const alpha = seen * part(own.opacity);
		const at = times(matrix, transformOf(own.transform));
		if (name === "use") {
			const of = byId.get((own.href ?? own["xlink:href"] ?? "").slice(1));
			const x = Number.parseFloat(own.x) || 0;
			const y = Number.parseFloat(own.y) || 0;
			const moved = times(at, [1, 0, 0, 1, x, y]);
			if (of?.name === "symbol")
				for (const each of of.children)
					walk(each, look, moved, alpha, depth + 1);
			else if (of) walk(of, look, moved, alpha, depth + 1);
			return;
		}
		const d = pathOf(node);
		if (d !== undefined) {
			const all = pathPoints(d);
			if (!all) {
				bad ??= d;
				return;
			}
			const line = paintOf(look.stroke, alpha * part(look["stroke-opacity"]));
			// Black, says SVG, which nobody means who gives it a stroke or no color.
			const said = paintOf(look.fill, alpha * part(look["fill-opacity"]));
			const hasLine = line !== undefined && line !== "none";
			const inside = name === "line" ? undefined : said;
			const isFilled = inside !== undefined && inside !== "none";
			const width = look["stroke-width"];
			// Who says how wide a line is wants to see it, also without a color.
			const isMeant = line === undefined && width !== undefined;
			if (!hasLine && !isFilled && !isMeant && (said ?? line) === "none")
				return;
			if (!strokes.length && !hasLine && isPaper(node, sheet)) return;
			const [a, b, c, e] = at;
			const by = Math.sqrt(Math.abs(a * e - b * c)) || 1;
			for (const own of all) {
				if (!own.length) continue;
				strokes.push({
					points: own.map(({ x, y }) => ({
						x: a * x + c * y + at[4],
						y: b * x + e * y + at[5],
					})),
					color: hasLine ? line : isFilled ? "none" : color,
					...(isFilled && own.length > 2 && { fill: inside }),
					width: (width ? Number.parseFloat(width) || 0 : 2) * by,
				});
			}
			return;
		}
		if (depth && ASIDE.has(name)) return;
		for (const child of node.children) walk(child, look, at, alpha, depth + 1);
	};
	walk(root, {}, STILL, 1, 0);
	if (strokes.length > MOST)
		return `This picture has more than ${MOST} parts. Draw it with fewer.`;
	if (!strokes.length)
		return bad === undefined
			? "There is nothing to be seen in this `svg`: it needs shapes such as `<path>`, `<circle>` or `<ellipse>`."
			: `This path cannot be read: ${JSON.stringify(bad.slice(0, 80))}.`;
	return strokes;
}
