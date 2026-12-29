import type { DocBlock, StyleRule } from "./types";

/** The built-in styles. A document keeps only what it changed about them. */
export const STYLES = {
	body: {},
	heading1: { weight: 700 },
	heading2: { weight: 700 },
	heading3: { weight: 700 },
	title: { size: 40, weight: 700, align: "center", before: 96, after: 12 },
	subtitle: { size: 24, align: "center", after: 12 },
	info: { size: 18.67, align: "center" },
	abstract: { size: 15, firstLine: 2 },
} as const satisfies Record<string, StyleRule>;
export type StyleId = keyof typeof STYLES;
export const STYLE_IDS = Object.keys(STYLES) as StyleId[];

/**
 * What the editor draws where a style says nothing: only for a panel to count
 * on from.
 */
const DRAWN: Record<StyleId, Required<Pick<StyleRule, Adjustable>>> = {
	body: { size: 16, lineHeight: 1.75, firstLine: 0, before: 0, after: 0 },
	heading1: { size: 31, lineHeight: 1.3, firstLine: 0, before: 0, after: 0 },
	heading2: { size: 24, lineHeight: 1.3, firstLine: 0, before: 0, after: 0 },
	heading3: { size: 20, lineHeight: 1.3, firstLine: 0, before: 0, after: 0 },
	title: { size: 40, lineHeight: 1.3, firstLine: 0, before: 96, after: 12 },
	subtitle: { size: 24, lineHeight: 1.75, firstLine: 0, before: 0, after: 12 },
	info: { size: 18.67, lineHeight: 1.75, firstLine: 0, before: 0, after: 0 },
	abstract: { size: 15, lineHeight: 1.75, firstLine: 2, before: 0, after: 0 },
};

/** What the panel offers to adjust, and how far. */
export const ADJUST = {
	size: { step: 0, min: 12, max: 56 },
	lineHeight: { step: 0.05, min: 1, max: 3 },
	firstLine: { step: 1, min: 0, max: 4 },
	before: { step: 2, min: 0, max: 200 },
	after: { step: 2, min: 0, max: 80 },
} as const;
export type Adjustable = keyof typeof ADJUST;

export const ALIGNS = ["left", "center", "right", "justify"] as const;
export type Align = (typeof ALIGNS)[number];
export const alignOf = (
	styles: Record<string, StyleRule> | undefined,
	id: StyleId,
): Align => {
	const rule: StyleRule = { ...STYLES[id], ...styles?.[id] };
	return rule.align ?? "left";
};

export const isStyle = (id: unknown): id is StyleId =>
	typeof id === "string" && Object.hasOwn(STYLES, id);

/** Undefined for blocks that have none, such as a list or a picture. */
export function styleOf(block: DocBlock): StyleId | undefined {
	if (block.type === "heading") {
		const id = `heading${block.props.level ?? 1}`;
		return isStyle(id) ? id : undefined;
	}
	if (block.type !== "paragraph") return undefined;
	return isStyle(block.props.style) ? block.props.style : "body";
}

/** The type and the props that a block with this style has. */
export const blockOf = (id: StyleId) =>
	id.startsWith("heading")
		? {
				type: "heading",
				props: { level: Number(id.slice(-1)), style: undefined },
			}
		: {
				type: "paragraph",
				props: { style: id === "body" ? undefined : id },
			};

export function styleValue(
	styles: Record<string, StyleRule> | undefined,
	id: StyleId,
	key: Adjustable,
): number {
	return styles?.[id]?.[key] ?? DRAWN[id][key];
}

/** What Word lists, by name and in points; pixels are 4/3 of them. */
const SIZES = [
	["小五", 9],
	["五号", 10.5],
	["小四", 12],
	["四号", 14],
	["小三", 15],
	["三号", 16],
	["小二", 18],
	["二号", 22],
	["小一", 24],
	["一号", 26],
	["小初", 36],
	["初号", 42],
] as const;
const pixels = (points: number) => Math.round((points * 400) / 3) / 100;

/** "四号", or in points; undefined for a size that Word does not list. */
export function sizeName(size: number, chinese: boolean) {
	const found = SIZES.find(
		([, points]) => Math.abs(pixels(points) - size) < 0.1,
	);
	return found && (chinese ? found[0] : `${found[1]} pt`);
}

/** From the largest down, as Word lists them: for the menu of sizes. */
export const wordSizes = (chinese: boolean) =>
	SIZES.map(([name, points]) => ({
		size: pixels(points),
		label: chinese ? name : `${points} pt`,
	})).reverse();

/** One step more or less, within what makes sense. Sizes go by Word's list. */
export function adjusted(value: number, key: Adjustable, by: 1 | -1) {
	if (key === "size") {
		const all = SIZES.map(([, points]) => pixels(points));
		return (
			(by > 0
				? all.find((size) => size > value + 0.1)
				: all.filter((size) => size < value - 0.1).at(-1)) ?? value
		);
	}
	const { step, min, max } = ADJUST[key];
	const next = Math.round((value + by * step) * 100) / 100;
	return Math.min(max, Math.max(min, next));
}

/** It comes from a file: only numbers, and colors that are nothing else. */
const number = (value: unknown, min: number, max: number) =>
	typeof value === "number" && value >= min && value <= max ? value : undefined;

/**
 * The rules of all styles, within `scope`. Blocks only have a class, so a style
 * that changed is this one text, and no block is drawn again.
 */
/** Names in, a list of families out: the editor has the one, a server its own. */
export type FontStack = (font: string) => string;

const fontsOf = ({ font }: StyleRule) =>
	[font?.latin, font?.zh]
		.filter((name) => typeof name === "string" && name)
		.join(", ");

/** As declarations. Chinese beside a Latin font chosen for some words needs its own. */
function fontCss(rule: StyleRule, stack: FontStack | undefined): string[] {
	const names = fontsOf(rule);
	const all = names && stack?.(names);
	if (!all) return [];
	const zh = typeof rule.font?.zh === "string" && stack?.(rule.font.zh);
	return [...(zh ? [`--fo-cjk:${zh}`] : []), `font-family:${all}`];
}

/** In the editor also as a variable: a reference has a font of its own for its "@". */
function sheetFont(rule: StyleRule, stack: FontStack | undefined): string[] {
	const names = fontsOf(rule);
	const css = fontCss(rule, stack);
	return css.length ? [...css, `--yd-font:${stack?.(names)}`] : css;
}

/** What a style says about the block, and about the text in it. */
function declarations(rule: StyleRule) {
	const block: string[] = [];
	const text: string[] = [];
	const size = number(rule.size, 6, 200);
	if (size) block.push(`font-size:${size}px`);
	const before = number(rule.before, 0, 400);
	if (before !== undefined) block.push(`margin-top:${before}px`);
	const after = number(rule.after, 0, 400);
	if (after !== undefined) block.push(`margin-bottom:${after}px`);
	const height = number(rule.lineHeight, 0.8, 5);
	const first = number(rule.firstLine, -10, 10);
	// In the middle, or on the right: an indent would only push it off.
	if (first && !["center", "right"].includes(rule.align ?? ""))
		text.push(`text-indent:${first}em`);
	const weight = number(rule.weight, 100, 900);
	if (weight) text.push(`font-weight:${weight}`);
	if (rule.italic === true) text.push("font-style:italic");
	if (rule.color && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(rule.color))
		text.push(`color:${rule.color}`);
	const align = ["center", "right", "justify"].includes(rule.align ?? "")
		? `text-align:${rule.align}`
		: "";
	return { block, text, height, align };
}

/** But not where a block has a line height of its own. */
const lines = (of: string, height: number) =>
	`${of}:not([data-lh]){--line:${height}}\n${of}:not([data-lh]) .fo-rich{line-height:var(--line)}`;

export function styleSheet(
	scope: string,
	styles: Record<string, StyleRule> = {},
	stack?: FontStack,
): string {
	const out: string[] = [];
	// The font of the body text is that of lists, tables and captions too.
	const base = sheetFont(styles.body ?? {}, stack);
	if (base.length) out.push(`${scope} .fo-page{${base.join(";")}}`);
	for (const id of STYLE_IDS) {
		const { block, text, height, align } = declarations({
			...STYLES[id],
			...styles[id],
		});
		const of = `${scope} .fo-blk.yd-s-${id}`;
		// Half of a pair is the body's, as in Word.
		if (id !== "body" && styles[id]?.font)
			block.push(
				...sheetFont(
					{ font: { ...styles.body?.font, ...styles[id].font } },
					stack,
				),
			);
		// Twice the class: it goes before what the editor says of a heading's size.
		if (block.length) out.push(`${of}.yd-s-${id}{${block.join(";")}}`);
		if (id === "body") {
			// Lists too, as in Word: only their size and lines, not their indent.
			const like = block.filter((each) => each.startsWith("font-size:"));
			const lists = `${scope} .fo-blk:is(.fo-blk-bulleted,.fo-blk-numbered,.fo-blk-todo)`;
			if (like.length) out.push(`${lists}{${like.join(";")}}`);
			if (height) out.push(lines(lists, height));
		}
		if (height) out.push(lines(of, height));
		// And as far as a paragraph is moved in by itself.
		const own = text.map((each) =>
			each.replace(
				/^text-indent:(.+)$/,
				"text-indent:calc($1 + var(--fo-first, 0em))",
			),
		);
		if (own.length) out.push(`${of} .fo-rich{${own.join(";")}}`);
		if (text.some((each) => each.startsWith("text-indent")))
			out.push(
				`${of}:is([style*="align: center"],[style*="align: right"]) .fo-rich{text-indent:0}`,
			);
		// What was set on one block stays.
		if (align) out.push(`${of}{${align}}`);
	}
	return out.join("\n");
}

/** The same for one block of HTML that has to do without the sheet. */
export function inlineStyle(
	id: StyleId,
	styles: Record<string, StyleRule> = {},
	stack?: FontStack,
): string {
	const own = styles[id]?.font;
	const rule: StyleRule = { ...STYLES[id], ...styles[id] };
	// Headings are heavy wherever they are read.
	if (id.startsWith("heading") && !styles[id]?.weight) delete rule.weight;
	const { block, text, height, align } = declarations(rule);
	return [
		...fontCss({ font: { ...styles.body?.font, ...own } }, stack),
		...block,
		height && `line-height:${height}`,
		...text,
		align,
	]
		.filter(Boolean)
		.join(";");
}
