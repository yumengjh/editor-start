import { boundsOfAll, inflate, lookupIn } from "./geometry";
import type { BoardData } from "./model";
import {
	GRAIN_PATH,
	GRAIN_SIZE,
	type Painting,
	type PathPrimitive,
	paint,
} from "./paint";
import { FONT_FAMILY } from "./text";

export const escapeXml = (text: string) =>
	text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		// biome-ignore lint/suspicious/noControlCharactersInRegex: not allowed in XML, even escaped
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

const n = (value: number) => String(Math.round(value * 1000) / 1000);

export interface SvgOptions {
	/** Room around the content, in board units. Default 24. */
	padding?: number;
	/**
	 * What the color "auto" becomes. Default: black. Any CSS color works, so
	 * a page can pass a variable and have the drawing follow its theme.
	 */
	ink?: string;
	/** Color behind the drawing. Default: none, transparent. */
	background?: string;
	/** Class of the `<svg>` element. */
	className?: string;
	/** Accessible name. */
	title?: string;
}

/**
 * Draws elements as SVG. `prefix`: several pictures can be on one page, and the
 * ids of their textures and clips must differ. `defs()` goes before the rest.
 */
export function svgPainter(prefix: string, ink: string) {
	const color = (value: string) =>
		escapeXml(
			value === "auto" ? ink : value === "auto-inverse" ? "#ffffff" : value,
		);
	const grains = new Map<string, string>();
	const grain = (value: string) => {
		let id = grains.get(value);
		if (!id) {
			id = `${prefix}g${grains.size}`;
			grains.set(value, id);
		}
		return `url(#${id})`;
	};

	const drawPath = (p: PathPrimitive) => {
		const attributes = [`d="${p.d}"`];
		const fill = p.fill && p.fill !== "none" ? color(p.fill) : "none";
		attributes.push(
			`fill="${p.grain && fill !== "none" ? grain(fill) : fill}"`,
		);
		if (p.stroke && p.stroke !== "none") {
			attributes.push(
				`stroke="${color(p.stroke)}" stroke-width="${n(p.width ?? 1)}" stroke-linejoin="round" stroke-linecap="${p.cap ?? "round"}"`,
			);
			if (p.dash)
				attributes.push(`stroke-dasharray="${p.dash.map(n).join(" ")}"`);
		}
		if (p.opacity !== undefined) attributes.push(`opacity="${p.opacity}"`);
		return `<path ${attributes.join(" ")}/>`;
	};

	let clips = 0;
	const draw = ({ matrix, primitives }: Painting) => {
		const body = primitives
			.map((p) => {
				if (p.kind === "path") return drawPath(p);
				if (p.kind === "text")
					return `<text font-size="${n(p.size)}" font-weight="${p.bold ? 600 : 400}" fill="${color(p.color)}" text-anchor="${p.anchor}" xml:space="preserve">${p.lines
						.map(
							(line) =>
								`<tspan x="${n(line.x)}" y="${n(line.y)}">${escapeXml(line.text)}</tspan>`,
						)
						.join("")}</text>`;
				const id = `${prefix}c${clips++}`;
				return `<clipPath id="${id}"><rect width="${n(p.w)}" height="${n(p.h)}" rx="${n(p.radius)}"/></clipPath><image href="${escapeXml(p.src)}" width="${n(p.w)}" height="${n(p.h)}" preserveAspectRatio="none" clip-path="url(#${id})">${p.alt ? `<title>${escapeXml(p.alt)}</title>` : ""}</image>`;
			})
			.join("");
		if (!body) return "";
		const identity = matrix.every((v, i) => v === (i === 0 || i === 3 ? 1 : 0));
		return identity
			? body
			: `<g transform="matrix(${matrix.map((v) => String(Math.round(v * 1e5) / 1e5)).join(" ")})">${body}</g>`;
	};
	const defs = () =>
		grains.size
			? `<defs>${[...grains]
					.map(
						([fill, id]) =>
							`<pattern id="${id}" width="${GRAIN_SIZE}" height="${GRAIN_SIZE}" patternUnits="userSpaceOnUse"><path d="${GRAIN_PATH}" fill="${fill}"/></pattern>`,
					)
					.join("")}</defs>`
			: "";
	return { draw, defs };
}

/** A board as one SVG image, cropped to its content. Works without a browser. */
export function boardToSvg(
	board: Pick<BoardData, "elements">,
	options: SvgOptions = {},
): string {
	const lookup = lookupIn(board.elements);
	const padding = options.padding ?? 24;
	const box = inflate(
		boundsOfAll(board.elements, lookup) ?? { x: 0, y: 0, w: 320, h: 180 },
		padding,
	);
	const painter = svgPainter(
		`yb${hash(board.elements.map((el) => el.id).join())}`,
		options.ink ?? "#1c1c1e",
	);
	const content = board.elements
		.map((el) => painter.draw(paint(el, lookup)))
		.join("");
	const attributes = [
		'xmlns="http://www.w3.org/2000/svg"',
		`viewBox="${[box.x, box.y, box.w, box.h].map(n).join(" ")}"`,
		`width="${n(box.w)}" height="${n(box.h)}"`,
		`font-family="${escapeXml(FONT_FAMILY)}"`,
		'role="img"',
	];
	if (options.className)
		attributes.push(`class="${escapeXml(options.className)}"`);
	const title = options.title
		? `<title>${escapeXml(options.title)}</title>`
		: "";
	const back = options.background
		? `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.w)}" height="${n(box.h)}" fill="${escapeXml(options.background)}"/>`
		: "";
	return `<svg ${attributes.join(" ")}>${title}${painter.defs()}${back}${content}</svg>`;
}

export function hash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i);
	return (h >>> 0).toString(36);
}
