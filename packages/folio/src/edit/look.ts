/**
 * How blocks look, and words in them: all that a person can set in the
 * toolbars and menus. The names are those of the arguments of the tool.
 */
import {
	LINE_COLORS,
	type LineColor,
	type LineMark,
	readMark,
	setMark as setLines,
} from "../code/marks";
import {
	type Block,
	getSchema,
	type MarkKey,
	parseInline,
	type Run,
	setMark,
	textOf,
} from "../core";
import { BG_NAMES, TEXT_NAMES } from "../model/colors";
import { runsEqual, safeHref } from "../model/inline";
import { readSticker, STICKER_MIN, stickerProps } from "../model/sticker";
import {
	boxesNamed,
	type CellBox,
	fillCells,
	growBox,
	lastCell,
	mergeCells,
	mergesOf,
	splitCells,
	TABLE_OPTIONS,
	type TableOption,
	type TableProps,
} from "../model/table";
import { styleTools } from "../model/textStyles";
import { isWeight, TEXT_WEIGHTS } from "../model/weight";

type Props = Block["props"];

export interface Look {
	/** Only these words. Without it: all of the block. */
	text?: string;
	/** Everywhere they are. */
	all?: boolean;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
	code?: boolean;
	/** `none` takes this and the colors away. */
	link?: string;
	color?: string;
	/** Of words, of cells, or of lines of code. */
	background?: string;
	/** Pixels; 0 is the usual size. */
	size?: number;
	/** 300, 400, 500 or 700; 0 is the usual one. */
	weight?: number;
	align?: string;
	/** 0 is the usual one. */
	line_height?: number;
	indent?: number;
	/** Percent of the width of the text; 0: a picture's own size. */
	width?: number;
	place?: string;
	x?: number;
	y?: number;
	rotate?: number;
	flip?: boolean;
	behind?: boolean;
	/** `B2`, `A1:C1`, `B`, `2:3`. */
	cells?: string;
	merge?: boolean;
	header_row?: boolean;
	header_column?: boolean;
	end_borders?: boolean;
	side_borders?: boolean;
	inner_borders?: boolean;
	/** `1,3-5`. */
	lines?: string;
	language?: string;
	wrap?: boolean;
	line_numbers?: boolean;
	collapsed?: boolean;
}
type Name = keyof Look;
/** What a plugin has for words, by the argument for it. */
const ofPlugins = () => styleTools() as { name: string }[] as { name: Name }[];

/** Something the agent can put right: it reads the words. */
export class Wrong extends Error {}
export const wrong = (text: string): never => {
	throw new Wrong(text);
};

export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export function canonical(value: unknown): string {
	return JSON.stringify(value, (_, each) =>
		each && typeof each === "object" && !Array.isArray(each)
			? Object.fromEntries(
					Object.keys(each)
						.sort()
						.map((key) => [key, each[key]]),
				)
			: each,
	);
}

const WORDS = [
	"bold",
	"italic",
	"underline",
	"strike",
	"code",
	"link",
	"color",
	"size",
	"weight",
] as const satisfies readonly Name[];
const OPTIONS = {
	header_row: "headerRow",
	header_column: "headerColumn",
	end_borders: "endBorders",
	side_borders: "sideBorders",
	inner_borders: "innerBorders",
} as const satisfies Partial<Record<Name, TableOption>>;

const TEXT: readonly Name[] = ["text", "all", ...WORDS, "background", "align"];
/** What there is to set, by the type; any other with text is as `text`. */
const TAKES: Record<string, readonly Name[]> = {
	text: [...TEXT, "line_height", "indent"],
	table: [...TEXT, "cells", "merge", ...(Object.keys(OPTIONS) as Name[])],
	image: ["width", "align"],
	sticker: ["width", "align", "place", "x", "y", "rotate", "flip", "behind"],
	code: [
		"lines",
		"background",
		"language",
		"wrap",
		"line_numbers",
		"collapsed",
	],
};
const takenBy = (block: Block): readonly Name[] =>
	Object.keys(TAKES).includes(block.type) && block.type !== "text"
		? TAKES[block.type]
		: block.content
			? TAKES.text
			: [];
/** With those of plugins. */
const allTakenBy = (block: Block): readonly Name[] => {
	const takes = takenBy(block);
	return takes.includes("text")
		? [...takes, ...ofPlugins().map(({ name }) => name)]
		: takes;
};

const HEX = /^#(?:[\da-f]{6}|[\da-f]{8})$/i;
function colorOf(value: string, names: Record<string, string>) {
	const name = value.trim().toLowerCase();
	if (name === "none") return undefined;
	if (Object.keys(names).includes(name)) return names[name];
	return HEX.test(name)
		? name
		: wrong(
				`There is no color ${JSON.stringify(value)}. Take one of ${Object.keys(names).join(", ")}, one like #d83931, or \`none\`.`,
			);
}

/** The marks to set, `undefined` to take one away. */
function marksOf(look: Look): [MarkKey, string | true | undefined][] {
	const out: [MarkKey, string | true | undefined][] = [];
	for (const name of ["bold", "italic", "underline", "strike"] as const)
		if (look[name] !== undefined) out.push([name, look[name] || undefined]);
	if (look.link !== undefined) {
		const link = look.link.trim();
		const href = link && link !== "none" ? safeHref(link) : undefined;
		if (href === "#" && link !== "#") wrong("This address cannot be a link.");
		out.push(["link", href]);
	}
	if (look.color !== undefined)
		out.push(["color", colorOf(look.color, TEXT_NAMES)]);
	if (look.size !== undefined)
		out.push(["size", look.size ? `${look.size}px` : undefined]);
	if (look.weight !== undefined) {
		if (look.weight && !isWeight(look.weight))
			wrong(`\`weight\` is one of ${TEXT_WEIGHTS.join(", ")}, or 0.`);
		out.push(["weight", look.weight ? String(look.weight) : undefined]);
	}
	for (const { key, name, read } of styleTools()) {
		const said = (look as Record<string, unknown>)[name];
		if (said === undefined) continue;
		const own = read(said);
		if (typeof own === "string") wrong(own);
		else out.push([key, own.value ?? undefined]);
	}
	// Last: it is raw text, and leaves nothing of bold and the like.
	if (look.code !== undefined) out.push(["code", look.code || undefined]);
	return out;
}

/** Where these words are; without words, everything. */
function spansOf(runs: Run[], words: string | undefined): [number, number][] {
	const text = textOf(runs);
	if (words === undefined) return text ? [[0, text.length]] : [];
	const spans: [number, number][] = [];
	for (
		let at = text.indexOf(words);
		at >= 0;
		at = text.indexOf(words, at + words.length)
	)
		spans.push([at, at + words.length]);
	return spans;
}

function marked(
	runs: Run[],
	words: string | undefined,
	marks: ReturnType<typeof marksOf>,
): Run[] {
	let next = runs;
	for (const [from, to] of spansOf(runs, words))
		for (const [key, value] of marks)
			next = setMark(next, from, to, key, value);
	return runsEqual(runs, next) ? runs : next;
}

/** What is set, and what is taken away. */
function withProps(props: Props, more: Props): Props {
	const next = { ...props };
	for (const [name, value] of Object.entries(more))
		if (value === undefined) delete next[name];
		else next[name] = value;
	return next;
}

function boxesOf(props: TableProps, cells: string | undefined): CellBox[] {
	const height = props.rows.length;
	const width = Math.max(0, ...props.rows.map((row) => row.length));
	if (cells === undefined)
		return [{ r0: 0, r1: height - 1, c0: 0, c1: width - 1 }];
	return (
		boxesNamed(cells, height, width) ??
		wrong(
			`There are no cells ${JSON.stringify(cells)}: this table has A1:${lastCell(height, width)}. They are named \`B2\`, \`A1:C1\`, \`B\` or \`2\`.`,
		)
	);
}

function table(block: Block, look: Look, words: string | undefined): Block {
	let props = block.props as TableProps;
	if (!Array.isArray(props.rows) || !props.rows.every(Array.isArray))
		wrong(`${block.id} is broken: write it anew with \`update_blocks\`.`);
	const boxes = boxesOf(props, look.cells);
	const isIn = (r: number, c: number) =>
		boxes.some((b) => r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1);
	const put = (more: Partial<TableProps>) => {
		props = withProps(props, more) as TableProps;
	};
	const marks = marksOf(look);
	if (look.background !== undefined) {
		const color = colorOf(look.background, BG_NAMES);
		if (words !== undefined) marks.push(["bg", color]);
		else
			for (const box of boxes)
				put(fillCells(props, growBox(mergesOf(props), box), color));
	}
	if (marks.length)
		put({
			rows: props.rows.map((row, r) =>
				row.map((cell, c) => (isIn(r, c) ? marked(cell, words, marks) : cell)),
			),
		});
	if (look.align !== undefined) {
		if (look.align === "justify")
			wrong("Columns are aligned `left`, `center` or `right`.");
		const { align } = look;
		put({
			align: props.rows[0].map((_, c) => {
				const was = props.align?.[c] ?? null;
				if (!boxes.some((b) => c >= b.c0 && c <= b.c1)) return was;
				// Left is how a column is that says nothing.
				return align === "left" && was === null
					? was
					: (align as TableProps["align"][number]);
			}),
		});
	}
	if (look.merge !== undefined)
		for (const box of boxes) {
			const { r0, r1, c0, c1 } = box;
			if (look.merge && look.cells === undefined)
				wrong("Say which `cells` to merge.");
			if (look.merge && r0 === r1 && c0 === c1)
				wrong("One cell alone cannot be merged: `cells` is like `A1:C1`.");
			put(look.merge ? mergeCells(props, box) : splitCells(props, box));
		}
	for (const [name, option] of Object.entries(OPTIONS)) {
		const value = look[name as keyof typeof OPTIONS];
		if (value !== undefined)
			put({ [option]: value === TABLE_OPTIONS[option] ? undefined : value });
	}
	return { ...block, props };
}

function code(block: Block, look: Look): Block {
	const more: Props = {};
	if (look.language !== undefined) more.language = look.language.trim();
	if (look.wrap !== undefined) more.wrap = look.wrap;
	if (look.line_numbers !== undefined) more.lineNumbers = look.line_numbers;
	if (look.collapsed !== undefined)
		more.collapsed = look.collapsed || undefined;
	if ((look.lines === undefined) !== (look.background === undefined))
		wrong("In code, `lines` and `background` go together.");
	if (look.lines !== undefined && look.background !== undefined) {
		const color = look.background.trim().toLowerCase();
		if (color !== "none" && !LINE_COLORS.includes(color as LineColor))
			wrong(
				`Lines of code can have ${LINE_COLORS.join(", ")} as \`background\`, or \`none\`.`,
			);
		const lines =
			readMark(`{${look.lines}}`) ??
			wrong("`lines` are written like `3` or `1,3-5`.");
		const most = String(block.props.code ?? "").split("\n").length;
		let marks = (block.props.marks as LineMark[] | undefined) ?? [];
		for (const { from, to } of lines) {
			if (to > most) wrong(`This code has ${most} lines.`);
			marks = setLines(
				marks,
				from,
				to,
				color === "none" ? undefined : (color as LineColor),
			);
		}
		more.marks = marks.length ? marks : undefined;
	}
	return { ...block, props: withProps(block.props, more) };
}

function image(block: Block, look: Look): Block {
	const { width, align } = look;
	if (align === "justify")
		wrong("Pictures are aligned `left`, `center` or `right`.");
	return {
		...block,
		props: withProps(block.props, {
			...(width !== undefined && { width: width || undefined }),
			...(align !== undefined && {
				align: align === "center" ? undefined : align,
			}),
		}),
	};
}

function sticker(block: Block, look: Look): Block {
	const { width, align, place, x, y, rotate, flip, behind } = look;
	const was = readSticker(block.props);
	const free = (place ?? was.place) === "free";
	const more: Props = {};
	if (width !== undefined) {
		if (width < STICKER_MIN * 100)
			wrong(`A sticker is at least ${STICKER_MIN * 100} wide.`);
		more.width = width / 100;
	}
	if (align === "justify")
		wrong("Stickers are aligned `left`, `center` or `right`.");
	if (free && align !== undefined)
		wrong(
			"This sticker is placed freely: a small `x` is further left. For `align` say `place` is `line` as well.",
		);
	if (!free && [x, y, rotate, behind].some((each) => each !== undefined))
		wrong(
			"This sticker is on a line of its own: there `align` puts it `left`, `center` or `right`. For `x`, `y`, `rotate` and `behind` say `place` is `free` as well.",
		);
	if (align !== undefined) more.align = align === "left" ? undefined : align;
	if (place && place !== was.place) {
		more.place = place;
		const half = Number(more.width ?? was.width) / 2;
		if (free) {
			// About where it was on its line.
			more.x =
				was.align === "center" ? 0.5 : was.align === "right" ? 1 - half : half;
			more.y = half / (was.ratio ?? 1);
			more.align = undefined;
		} else if (align === undefined)
			more.align =
				was.x < 1 / 3 ? undefined : was.x > 2 / 3 ? "right" : "center";
	}
	if (x !== undefined) more.x = x / 100;
	if (y !== undefined) more.y = y / 100;
	if (rotate !== undefined) more.rotate = rotate;
	if (flip !== undefined) more.flip = flip;
	if (behind !== undefined) more.behind = behind;
	const next = stickerProps(withProps(block.props, more));
	return same(next, stickerProps(block.props))
		? block
		: { ...block, props: next };
}

function text(block: Block, look: Look, words: string | undefined): Block {
	const marks = marksOf(look);
	if (look.background !== undefined)
		marks.push(["bg", colorOf(look.background, BG_NAMES)]);
	const content = marks.length
		? marked(block.content ?? [], words, marks)
		: block.content;
	const more: Props = {};
	if (look.align !== undefined)
		more.align = look.align === "left" ? undefined : look.align;
	if (look.line_height !== undefined) {
		if (look.line_height && look.line_height < 0.5)
			wrong("`line_height` is 0, or from 0.5 to 5.");
		more.lineHeight = look.line_height || undefined;
	}
	if (look.indent !== undefined) {
		const schema = getSchema(block.type);
		if (!schema?.indentable)
			wrong(`${block.id} is a ${block.type}: it cannot be indented.`);
		// That of a list has to do with what is around it.
		if (!schema?.list) more.indent = look.indent || undefined;
	}
	return { ...block, content, props: withProps(block.props, more) };
}

const cellsOf = (block: Block, look: Look): Run[][] => {
	if (block.type !== "table") return [block.content ?? []];
	const props = block.props as TableProps;
	if (!Array.isArray(props.rows) || !props.rows.every(Array.isArray)) return [];
	return boxesOf(props, look.cells).flatMap(({ r0, r1, c0, c1 }) =>
		props.rows.slice(r0, r1 + 1).flatMap((row) => row.slice(c0, c1 + 1)),
	);
};

/** The blocks as they are to look. One that looks like that is as it was. */
export function looking(blocks: Block[], look: Look): Block[] {
	const names = (Object.keys(look) as Name[]).filter(
		(name) => look[name] !== undefined,
	);
	const where: Name[] = ["text", "all", "cells", "lines"];
	if (names.every((name) => where.includes(name)))
		wrong("Say what is to be different, such as `color` or `width`.");
	for (const block of blocks) {
		const takes = allTakenBy(block);
		const other = names.find((name) => !takes.includes(name));
		if (other)
			wrong(
				`\`${other}\` is nothing that ${block.id}, a ${block.type}, has.${takes.length ? ` It has ${takes.map((name) => `\`${name}\``).join(", ")}.` : ""}`,
			);
	}
	let words = look.text;
	if (words !== undefined) {
		if (
			!names.some(
				(name) =>
					name === "background" ||
					WORDS.some((it) => it === name) ||
					ofPlugins().some((it) => it.name === name),
			)
		)
			wrong("With `text` go looks of words, such as `bold` or `color`.");
		const count = (of: string) =>
			blocks
				.flatMap((block) => cellsOf(block, look))
				.reduce((sum, runs) => sum + spansOf(runs, of).length, 0);
		let found = words ? count(words) : 0;
		if (!found) {
			// As reading gives it, with its stars.
			words = textOf(parseInline(words));
			found = words ? count(words) : 0;
		}
		if (!found)
			wrong(
				`These words are not there: ${JSON.stringify(look.text)}. \`text\` is as one sees it, without Markdown, and within one block.`,
			);
		if (found > 1 && !look.all)
			wrong(
				`These words are there ${found} times: ${JSON.stringify(look.text)}. Say \`all\`, or give more of the text around them.`,
			);
	}
	return blocks.map((block) => {
		switch (block.type) {
			case "table":
				return table(block, look, words);
			case "code":
				return code(block, look);
			case "image":
				return image(block, look);
			case "sticker":
				return sticker(block, look);
			default:
				return text(block, look, words);
		}
	});
}
