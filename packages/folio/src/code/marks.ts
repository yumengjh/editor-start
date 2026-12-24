/**
 * Lines of a code block with a background of their own. After ``` they are
 * written the way other tools read them: `{1,3-5}` (VitePress, Docusaurus), and
 * `ins={7}`, `del={8}` for green and red (Expressive Code).
 */

/** Each with the name it is written with. */
const NAMES = {
	yellow: "",
	green: "ins",
	red: "del",
	blue: "blue",
	purple: "purple",
} as const;

export type LineColor = keyof typeof NAMES;
export const LINE_COLORS = Object.keys(NAMES) as LineColor[];

/** Lines count from 1, `to` is the last one. A type, to be a block's property. */
export type LineMark = { from: number; to: number; color: LineColor };

/** More than anyone marks; a limit for documents from elsewhere. */
const MOST = 2000;

/** Give the lines a color, or take it away. Marks stay sorted and apart. */
export function setMark(
	marks: readonly LineMark[],
	from: number,
	to: number,
	color?: LineColor,
): LineMark[] {
	const out: LineMark[] = [];
	for (const mark of marks) {
		if (mark.from < from)
			out.push({ ...mark, to: Math.min(mark.to, from - 1) });
		if (mark.to > to) out.push({ ...mark, from: Math.max(mark.from, to + 1) });
	}
	if (color) out.push({ from, to, color });
	out.sort((a, b) => a.from - b.from);
	const joined: LineMark[] = [];
	for (const mark of out) {
		const last = joined[joined.length - 1];
		if (last && last.color === mark.color && last.to + 1 === mark.from)
			last.to = mark.to;
		else joined.push({ ...mark });
	}
	return joined;
}

/** The marks in data from outside; undefined where there are none. */
export function cleanMarks(value: unknown): LineMark[] | undefined {
	if (!Array.isArray(value)) return;
	let marks: LineMark[] = [];
	for (const item of value.slice(0, MOST)) {
		const { from, to, color } = (item ?? {}) as Partial<LineMark>;
		if (
			Number.isSafeInteger(from) &&
			Number.isSafeInteger(to) &&
			LINE_COLORS.includes(color as LineColor) &&
			(from as number) >= 1 &&
			(to as number) >= (from as number)
		)
			marks = setMark(marks, from as number, to as number, color);
	}
	return marks.length ? marks : undefined;
}

const WORD = /^(?:([a-z]+)=)?\{([\d\s,-]+)\}$/;

/** Read one word: `{1,3-5}`, `ins={7}`. Null: it is something else. */
export function readMark(word: string): LineMark[] | null {
	const [, name = "", list] = WORD.exec(word) ?? [];
	const color = LINE_COLORS.find((key) => NAMES[key] === name);
	if (!list || !color) return null;
	const marks: LineMark[] = [];
	for (const part of list.split(",")) {
		if (!part.trim()) continue;
		const [, a, b] = /^\s*(\d{1,9})\s*(?:-\s*(\d{1,9})\s*)?$/.exec(part) ?? [];
		const from = Number(a);
		const to = Number(b ?? a);
		if (!(from >= 1 && to >= from)) return null;
		marks.push({ from, to, color });
	}
	return marks.length ? marks : null;
}

export function writeMarks(marks: readonly LineMark[] | undefined): string {
	return LINE_COLORS.map((color) => {
		const lines = (cleanMarks(marks) ?? [])
			.filter((mark) => mark.color === color)
			.map(({ from, to }) => (from === to ? from : `${from}-${to}`));
		const name = NAMES[color];
		return lines.length ? `${name && `${name}=`}{${lines.join(",")}}` : "";
	})
		.filter(Boolean)
		.join(" ");
}

/** What `writeMarks` wrote. */
export const readMarks = (text: string) =>
	cleanMarks(
		(text.match(/\S+/g) ?? []).flatMap((word) => readMark(word) ?? []),
	);

/** The color of each of the first `count` lines. */
export function lineColors(
	marks: readonly LineMark[] | undefined,
	count: number,
): Array<LineColor | undefined> {
	const colors = new Array<LineColor | undefined>(count).fill(undefined);
	for (const { from, to, color } of marks ?? [])
		for (let line = from; line <= to && line <= count; line++)
			colors[line - 1] = color;
	return colors;
}

const lineBreaks = (text: string) => text.split("\n").length - 1;

/**
 * Marks belong to the text, not to its number: after an edit they are on the
 * same lines. `caret` is where the edit ended, which tells a line added above
 * from one added below.
 */
export function moveMarks(
	marks: readonly LineMark[],
	before: string,
	after: string,
	caret: number,
): LineMark[] {
	if (!marks.length) return [];
	let tail = 0;
	const most = Math.min(before.length, after.length - caret);
	while (
		tail < most &&
		before[before.length - 1 - tail] === after[after.length - 1 - tail]
	)
		tail++;
	let head = 0;
	const shared = Math.min(before.length, after.length) - tail;
	while (head < shared && before[head] === after[head]) head++;

	const removed = lineBreaks(before.slice(head, before.length - tail));
	const added = lineBreaks(after.slice(head, after.length - tail));
	if (removed === added) return [...marks];
	const line = lineBreaks(before.slice(0, head));
	const colors = lineColors(marks, lineBreaks(before) + 1);
	const first = colors[line];
	const last = colors[line + removed];
	const nothingBefore = head === 0 || before[head - 1] === "\n";
	const nothingAfter = tail === 0 || before[before.length - tail] === "\n";
	// A new line has a color where the lines on both its sides have the same.
	const above =
		nothingBefore && !nothingAfter
			? line > 0 && colors[line - 1] === last
				? last
				: undefined
			: first;
	const below =
		nothingAfter && first !== colors[line + removed + 1] ? undefined : last;
	const between = above === below ? above : undefined;
	const middle = added
		? [above, ...new Array(added - 1).fill(between), below]
		: [nothingBefore && !nothingAfter ? last : first];
	return marksOf([
		...colors.slice(0, line),
		...middle,
		...colors.slice(line + removed + 1),
	]);
}

function marksOf(colors: ReadonlyArray<LineColor | undefined>): LineMark[] {
	const marks: LineMark[] = [];
	for (const [i, color] of colors.entries()) {
		if (!color) continue;
		const last = marks[marks.length - 1];
		if (last?.color === color && last.to === i) last.to = i + 1;
		else marks.push({ from: i + 1, to: i + 1, color });
	}
	return marks;
}
