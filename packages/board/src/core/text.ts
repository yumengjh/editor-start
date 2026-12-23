import type { Rect } from "./geometry";
import type { TextualElement } from "./model";
import { shapeTextArea } from "./shapes";

export const FONT_FAMILY =
	'-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", "Segoe UI", "Microsoft YaHei", "Noto Sans SC", Roboto, sans-serif';
export const LINE_HEIGHT = 1.3;

export const fontOf = (size: number, bold?: boolean) =>
	`${bold ? 600 : 400} ${size}px ${FONT_FAMILY}`;

/** Width of a piece of text at 100px. */
type Measure = (text: string, bold: boolean) => number;

const WIDE = /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}]/u;
/** Without a browser: good enough for the static picture of a board. */
const estimate: Measure = (text, bold) => {
	let width = 0;
	for (const char of text)
		width += WIDE.test(char)
			? 100
			: /[A-Z@%&mwMW]/.test(char)
				? 72
				: /[\s.,:;'|!iljI()[\]]/.test(char)
					? 29
					: 54;
	return bold ? width * 1.04 : width;
};

let measure: Measure | null = null;
function measurer(): Measure {
	if (measure) return measure;
	const context =
		typeof document === "undefined"
			? null
			: document.createElement("canvas").getContext("2d");
	if (!context) {
		measure = estimate;
		return measure;
	}
	const widths = [new Map<string, number>(), new Map<string, number>()];
	measure = (text, bold) => {
		const known = widths[bold ? 1 : 0];
		let width = known.get(text);
		if (width === undefined) {
			context.font = fontOf(100, bold);
			width = context.measureText(text).width;
			if (known.size > 5000) known.clear();
			known.set(text, width);
		}
		return width;
	};
	return measure;
}

/* Punctuation that may not start / end a line, as browsers do it. */
const NO_START =
	/^[!%),.:;?\]}¢°·’”‰′″℃、。々〉》」』】〕〗〞︰︱︳﹐﹑﹒﹔﹕﹖﹗！＂％＇），．：；？］｝～]/u;
const NO_END = /[([{£¥‘“〈《「『【〔〖〝﹙﹛（［｛￥]$/u;

/** Pieces of a paragraph a line may end after. */
function chunks(text: string): string[] {
	const out: string[] = [];
	let current = "";
	for (const char of text) {
		const space = char === " " || char === "\t";
		const breaks =
			current !== "" &&
			!space &&
			!NO_START.test(char) &&
			!NO_END.test(current) &&
			(/[\s\-–—]$/.test(current) ||
				WIDE.test(char) ||
				WIDE.test([...current.slice(-2)].pop() ?? ""));
		if (breaks) {
			out.push(current);
			current = char;
		} else current += char;
	}
	if (current) out.push(current);
	return out;
}

export function wrapText(
	text: string,
	fontSize: number,
	width: number,
	bold = false,
): string[] {
	const size = measurer();
	const max = (width / fontSize) * 100 + 0.5;
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		let line = "";
		for (const chunk of chunks(paragraph)) {
			// Spaces at the end of a line hang over the edge.
			if (!line || size((line + chunk).trimEnd(), bold) <= max) {
				line += chunk;
			} else {
				lines.push(line);
				line = chunk;
			}
			// A word wider than the box breaks anywhere.
			while (size(line.trimEnd(), bold) > max && [...line].length > 1) {
				const chars = [...line];
				let count = 1;
				while (
					count < chars.length - 1 &&
					size(chars.slice(0, count + 1).join(""), bold) <= max
				)
					count++;
				lines.push(chars.slice(0, count).join(""));
				line = chars.slice(count).join("");
			}
		}
		lines.push(line);
	}
	return lines;
}

export interface TextLayout {
	lines: string[];
	fontSize: number;
	/** The box the lines are placed in, relative to the element. */
	area: Rect;
	/** Top of the first line, relative to the element. */
	top: number;
	/** Width of the longest line. */
	width: number;
	height: number;
}

const layouts = new WeakMap<TextualElement, TextLayout>();

export function textArea(el: TextualElement): Rect {
	if (el.type === "shape") return shapeTextArea(el.kind, el.w, el.h);
	if (el.type === "text") return { x: 0, y: 0, w: el.w, h: el.h };
	const pad = Math.min(16, el.w * 0.09);
	return { x: pad, y: pad, w: el.w - pad * 2, h: el.h - pad * 2 };
}

/** Lines and positions of an element's text. */
export function layoutText(el: TextualElement): TextLayout {
	const known = layouts.get(el);
	if (known) return known;
	const area = textArea(el);
	const bold = el.bold ?? false;
	const wrap = el.type !== "text" || el.wrap === true;
	const breakAt = (size: number) =>
		wrap ? wrapText(el.text, size, area.w, bold) : el.text.split("\n");
	let fontSize = el.fontSize;
	let lines = breakAt(fontSize);
	// A sticky note keeps its size: long text gets smaller instead.
	if (el.type === "sticky")
		while (fontSize > 6 && lines.length * fontSize * LINE_HEIGHT > area.h) {
			fontSize = Math.max(6, fontSize * 0.93);
			lines = breakAt(fontSize);
		}
	const size = measurer();
	const width =
		(Math.max(0, ...lines.map((line) => size(line, bold))) * fontSize) / 100;
	const height = lines.length * fontSize * LINE_HEIGHT;
	const layout: TextLayout = {
		lines,
		fontSize,
		area,
		top: el.type === "shape" ? area.y + (area.h - height) / 2 : area.y,
		width,
		height,
	};
	layouts.set(el, layout);
	return layout;
}

/** Give a text element the size of its text. */
export function fitText<T extends TextualElement>(el: T): T {
	if (el.type !== "text") return el;
	const layout = layoutText(el);
	const w = el.wrap ? el.w : Math.max(layout.width + 2, el.fontSize * 0.6);
	if (w === el.w && layout.height === el.h) return el;
	return { ...el, w, h: layout.height };
}
