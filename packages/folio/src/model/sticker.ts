import { escapeHtml } from "./inline";
import { htmlAttributes, readAttributes, safeImageSrc } from "./media";
import type { Block } from "./types";

/**
 * Props of a sticker: a small picture on a line of its own, or placed freely
 * over the text. Sizes and positions are shares of the text's width, so a
 * note looks alike on a phone and on a computer.
 */
export interface StickerProps {
	[key: string]: unknown;
	/** The document's own copy of the picture, not an address in a pack. */
	src: string;
	/** Text for screen readers. */
	name: string;
	/** Width divided by height, to keep its room until the picture is there. */
	ratio?: number;
	width: number;
	place: "line" | "free";
	/** On its own line; left when left out. */
	align?: "center" | "right";
	/** Free: the centre, from the left edge of the text. */
	x?: number;
	/** Free: the centre, down from the place in the document it is kept at. */
	y?: number;
	/** Degrees, clockwise. Free stickers only. */
	rotate?: number;
	flip?: boolean;
	/** Free: under the text instead of over it. */
	behind?: boolean;
}

export const STICKER_WIDTH = 0.4;
export const STICKER_MIN = 0.06;

const number = (value: unknown, min: number, max: number, other: number) =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: other;
/** Four digits are finer than a pixel. */
const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** Degrees between -180 and 180. */
export const turned = (degrees: number) => {
	const rest = ((degrees % 360) + 360) % 360;
	return round(rest > 180 ? rest - 360 : rest);
};

/** A sticker's props with every value in range, whatever the document holds. */
export function readSticker(props: Record<string, unknown>) {
	const free = props.place === "free";
	return {
		src: typeof props.src === "string" ? props.src : "",
		name: typeof props.name === "string" ? props.name : "",
		ratio:
			Number(props.ratio) > 0 ? number(props.ratio, 0.05, 20, 1) : undefined,
		width: round(number(props.width, STICKER_MIN, 1, STICKER_WIDTH)),
		place: free ? ("free" as const) : ("line" as const),
		align:
			props.align === "center"
				? ("center" as const)
				: props.align === "right"
					? ("right" as const)
					: undefined,
		x: round(number(props.x, 0, 1, 0.5)),
		y: round(number(props.y, -50, 50, 0)),
		rotate: free ? turned(number(props.rotate, -1e6, 1e6, 0)) : 0,
		flip: props.flip === true,
		behind: free && props.behind === true,
	};
}
export type Sticker = ReturnType<typeof readSticker>;

/**
 * A block that takes no room and is not part of the text's order: lists count
 * on across it, and the caret passes it by.
 */
export const floats = (block: Block | undefined): boolean =>
	block?.type === "sticker" && block.props.place === "free";

const percent = (share: number) => `${round(share * 100)}%`;

/** Where the picture goes, in a box as wide as the text. */
export const stickerTransform = (s: Sticker): string =>
	[
		s.place === "free" ? "translate(-50%, -50%)" : "",
		s.rotate ? `rotate(${s.rotate}deg)` : "",
		s.flip ? "scaleX(-1)" : "",
	]
		.filter(Boolean)
		.join(" ");

export function stickerHtml(props: Record<string, unknown>): string {
	const s = readSticker(props);
	const transform = stickerTransform(s);
	const css = [
		// A percentage of a margin is one of the width, also from top to bottom.
		s.place === "free"
			? `position: absolute; left: ${percent(s.x)}; margin-top: ${percent(s.y)}; z-index: ${s.behind ? -1 : 1}; max-width: none; pointer-events: none`
			: "",
		`width: ${percent(s.width)}`,
		s.ratio ? `aspect-ratio: ${round(s.ratio)}` : "",
		transform ? `transform: ${transform}` : "",
	]
		.filter(Boolean)
		.join("; ");
	const box =
		s.place === "free"
			? "position: relative; height: 0"
			: `text-align: ${s.align ?? "left"}`;
	return `<div class="sticker${s.place === "free" ? " sticker-free" : ""}" style="${box}"><img src="${escapeHtml(
		safeImageSrc(s.src),
	)}" alt="${escapeHtml(s.name)}" style="${css}"></div>`;
}

/* ------------------------------------------------------------------ */
/* Markdown: an <img>, which others show as a plain picture            */
/* ------------------------------------------------------------------ */

export function stickerMarkdown(props: Record<string, unknown>): string {
	const s = readSticker(props);
	const free = s.place === "free";
	const parts = [
		s.place,
		s.align ?? "",
		s.ratio ? `ratio=${round(s.ratio)}` : "",
		free ? `x=${s.x}` : "",
		free ? `y=${s.y}` : "",
		s.rotate ? `rotate=${s.rotate}` : "",
		s.flip ? "flip" : "",
		s.behind ? "behind" : "",
	];
	return `<img${htmlAttributes({
		src: s.src,
		alt: s.name,
		width: percent(s.width),
		"data-sticker": parts.filter(Boolean).join(" "),
	})}>`;
}

const LINE = /^ {0,3}<img(\s(?:[^>"']|"[^"]*"|'[^']*')*)>[ \t]*$/i;

export function parseSticker(line: string): StickerProps | null {
	if (!line.includes("data-sticker")) return null;
	const tag = LINE.exec(line);
	const attrs =
		tag && readAttributes(tag[1], ["src", "alt", "width", "data-sticker"]);
	if (attrs?.["data-sticker"] === undefined) return null;
	const words = new Map(
		attrs["data-sticker"].split(/\s+/).map((word) => {
			const [key, value] = word.split("=");
			return [key, value === undefined ? true : Number(value)] as const;
		}),
	);
	const width = /^(\d+(?:\.\d+)?)%$/.exec(attrs.width ?? "");
	return stickerProps({
		src: attrs.src ?? "",
		name: attrs.alt ?? "",
		width: width ? Number(width[1]) / 100 : undefined,
		place: words.has("free") ? "free" : "line",
		align: words.has("center")
			? "center"
			: words.has("right")
				? "right"
				: undefined,
		ratio: words.get("ratio"),
		x: words.get("x"),
		y: words.get("y"),
		rotate: words.get("rotate"),
		flip: words.has("flip"),
		behind: words.has("behind"),
	});
}

/** Props as they are stored: in range, and without those that say nothing. */
export function stickerProps(props: Record<string, unknown>): StickerProps {
	const s = readSticker(props);
	const free = s.place === "free";
	return {
		src: s.src,
		name: s.name,
		width: s.width,
		place: s.place,
		...(s.ratio ? { ratio: round(s.ratio) } : null),
		...(s.align ? { align: s.align } : null),
		...(free ? { x: s.x, y: s.y } : null),
		...(s.rotate ? { rotate: s.rotate } : null),
		...(s.flip ? { flip: true } : null),
		...(s.behind ? { behind: true } : null),
	};
}
