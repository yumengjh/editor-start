/**
 * What is on a board or over the text, in words: for agents, who cannot make
 * anything of points and coordinates.
 */
import { type Lookup, lookupIn } from "./geometry";
import {
	type BoardColor,
	type BoardElement,
	type InkElement,
	isTextual,
	type LineEnd,
	type ShapeElement,
} from "./model";

/** So many are told one by one, and so much of their text. */
const MOST = 80;
const LONG = 500;

export interface Described {
	id?: string;
	text: string;
}

/** "yellow" for "#fff3a6": models know the word, not the number. */
export function colorName(color: BoardColor): string {
	if (color === "auto" || color === "none") return "";
	const hex = color.slice(1);
	const wide = hex.length > 4 ? 2 : 1;
	const [r, g, b] = [0, 1, 2].map((i) => {
		const part = hex.slice(i * wide, i * wide + wide);
		return Number.parseInt(wide === 1 ? part + part : part, 16) / 255;
	});
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const spread = max - min;
	if (spread < 0.07)
		return max < 0.25 ? "black" : min > 0.93 ? "white" : "gray";
	const hue =
		60 *
		(max === r
			? ((g - b) / spread + 6) % 6
			: max === g
				? (b - r) / spread + 2
				: (r - g) / spread + 4);
	const names: [to: number, name: string][] = [
		[14, "red"],
		[40, "orange"],
		[68, "yellow"],
		[165, "green"],
		[196, "cyan"],
		[250, "blue"],
		[290, "purple"],
		[345, "pink"],
		[361, "red"],
	];
	return names.find(([to]) => hue < to)?.[1] ?? "red";
}

const clip = (text: string) =>
	text.length > LONG ? `${text.slice(0, LONG)}…` : text;
const quoted = (text: string) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > 30 ? `“${line.slice(0, 30)}…”` : `“${line}”`;
};
const colored = (what: string, ...colors: BoardColor[]) => {
	const name = colors.map(colorName).find(Boolean);
	return name ? `${what} (${name})` : what;
};

const shapeName = ({ kind }: ShapeElement) =>
	kind === "rounded"
		? "rounded rectangle"
		: kind === "rect"
			? "rectangle"
			: kind;

function textOf(el: Exclude<BoardElement, InkElement>, lookup: Lookup): string {
	switch (el.type) {
		case "sticky":
			return `${colored("note", el.fill)}: ${clip(el.text) || "nothing yet"}`;
		case "text":
			return `${colored("text", el.textColor ?? "auto")}: ${clip(el.text)}`;
		case "shape": {
			const name = colored(shapeName(el), el.stroke, el.fill);
			return el.text ? `${name}: ${clip(el.text)}` : name;
		}
		case "image":
			return el.alt ? `picture: ${clip(el.alt)}` : "picture";
		case "line": {
			const end = ({ to }: LineEnd) => {
				const at = to === undefined ? undefined : lookup(to);
				if (!at || at.type === "line") return "";
				const name =
					at.type === "sticky"
						? "note"
						: at.type === "shape"
							? shapeName(at)
							: at.type;
				return isTextual(at) && at.text ? `${name} ${quoted(at.text)}` : name;
			};
			const [from, to] = [end(el.a), end(el.b)];
			const name = colored(
				el.arrowEnd || el.arrowStart ? "arrow" : "line",
				el.color,
			);
			return `${name}${from && ` from ${from}`}${to && ` to ${to}`}`;
		}
	}
}

/** Strokes are told all together: no single one of them says anything. */
export function describe(
	elements: readonly BoardElement[],
	{ ids = false, lookup = lookupIn(elements) } = {},
): Described[] {
	const strokes = elements.filter((el) => el.type === "ink");
	const others = elements.filter((el) => el.type !== "ink");
	const said: Described[] = others.slice(0, MOST).map((el) => ({
		...(ids && { id: el.id }),
		text: textOf(el, lookup),
	}));
	if (others.length > MOST) said.push({ text: `${others.length - MOST} more` });
	if (strokes.length) {
		const kinds = new Map<string, number>();
		for (const { tool, color } of strokes) {
			const kind = [colorName(color), tool].filter(Boolean).join(" ");
			kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
		}
		const by = [...kinds].map(([kind, count]) => `${count} with a ${kind}`);
		said.push({
			text: `drawn or written by hand, which cannot be read here: ${strokes.length} ${strokes.length === 1 ? "stroke" : "strokes"}, ${by.join(", ")}`,
		});
	}
	return said;
}
