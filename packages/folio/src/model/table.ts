import { normalize, textOf } from "./inline";
import type { Run } from "./types";

/**
 * What a table has besides its text: merged cells, backgrounds, a shaded first
 * row or column, and which borders it draws. Cells are counted from 0.
 * `rows` stays a full grid: the cells a merged one covers are in it, empty.
 */
export interface CellArea {
	row: number;
	col: number;
	rows: number;
	cols: number;
}
/** Cells with a background, a color as `#rrggbb` or `#rrggbbaa`. */
export interface CellFill extends CellArea {
	color: string;
}
export type CellAlign = "left" | "center" | "right" | null;

export interface TableLook {
	merges?: CellArea[];
	fills?: CellFill[];
	/** Shade the first row, the first column. Default false. */
	headerRow?: boolean;
	headerColumn?: boolean;
	/** Draw the outer borders at the top and bottom, left and right. Default true. */
	endBorders?: boolean;
	sideBorders?: boolean;
	/** Draw the lines between the cells. Default true. */
	innerBorders?: boolean;
}
export interface TableProps extends TableLook {
	[key: string]: unknown;
	rows: Run[][][];
	align: CellAlign[];
}
/** Rows and columns from `r0:c0` up to and including `r1:c1`. */
export interface CellBox {
	r0: number;
	r1: number;
	c0: number;
	c1: number;
}

/** The options of a table, with what holds when nothing is said. */
export const TABLE_OPTIONS = {
	headerRow: false,
	headerColumn: false,
	endBorders: true,
	sideBorders: true,
	innerBorders: true,
} as const;
export type TableOption = keyof typeof TABLE_OPTIONS;
export const TABLE_OPTION_NAMES = Object.keys(TABLE_OPTIONS) as TableOption[];

export const tableOption = (props: TableLook, name: TableOption): boolean =>
	typeof props[name] === "boolean" ? props[name] : TABLE_OPTIONS[name];

/** The change of props that turns an option over. */
export const toggleTableOption = (props: TableLook, name: TableOption) => {
	const value = !tableOption(props, name);
	return { [name]: value === TABLE_OPTIONS[name] ? undefined : value };
};

/** Which lines there are, in one word: all, only between the cells, only around them, none. */
export const TABLE_BORDERS = ["all", "inner", "outer", "none"] as const;
export type TableBorders = (typeof TABLE_BORDERS)[number];
/** Undefined when only some of the outer ones are there. */
export function bordersOf(props: TableLook): TableBorders | undefined {
	const ends = tableOption(props, "endBorders");
	if (ends !== tableOption(props, "sideBorders")) return undefined;
	return tableOption(props, "innerBorders")
		? ends
			? "all"
			: "inner"
		: ends
			? "outer"
			: "none";
}
/** The change of props that gives a table those lines. */
export function withBorders(borders: TableBorders) {
	const outer = borders === "all" || borders === "outer" ? undefined : false;
	const inner = borders === "all" || borders === "inner" ? undefined : false;
	return { endBorders: outer, sideBorders: outer, innerBorders: inner };
}

const COLOR = /^#(?:[\da-f]{6}|[\da-f]{8})$/i;
export const boxOf = (a: CellArea): CellBox => ({
	r0: a.row,
	r1: a.row + a.rows - 1,
	c0: a.col,
	c1: a.col + a.cols - 1,
});
const areaOf = (b: CellBox): CellArea => ({
	row: b.r0,
	col: b.c0,
	rows: b.r1 - b.r0 + 1,
	cols: b.c1 - b.c0 + 1,
});
const meet = (a: CellBox, b: CellBox) =>
	a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;

function sizeOf(props: { rows: unknown; align?: unknown }) {
	const rows = Array.isArray(props.rows) ? props.rows : [];
	let width = Array.isArray(props.align) ? props.align.length : 0;
	for (const row of rows)
		if (Array.isArray(row)) width = Math.max(width, row.length);
	return { height: rows.length, width };
}

/** Areas of any origin, as far as they are areas of a table of this size. */
function areas<T extends CellArea>(
	value: unknown,
	height: number,
	width: number,
): T[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item: Partial<T> | null) => {
		if (typeof item !== "object" || item === null) return [];
		const { row, col, rows, cols } = item;
		if (
			![row, col, rows, cols].every((n) => Number.isInteger(n)) ||
			(row as number) < 0 ||
			(col as number) < 0 ||
			(rows as number) < 1 ||
			(cols as number) < 1 ||
			(row as number) >= height ||
			(col as number) >= width
		)
			return [];
		return [
			{
				...(item as T),
				rows: Math.min(rows as number, height - (row as number)),
				cols: Math.min(cols as number, width - (col as number)),
			},
		];
	});
}

/** The merged cells that hold: more than one cell each, none over another. */
export function mergesOf(props: TableProps): CellArea[] {
	if (!props.merges) return [];
	const { height, width } = sizeOf(props);
	const out: CellArea[] = [];
	for (const { row, col, rows, cols } of areas<CellArea>(
		props.merges,
		height,
		width,
	)) {
		const area = { row, col, rows, cols };
		if (
			rows * cols > 1 &&
			!out.some((other) => meet(boxOf(other), boxOf(area)))
		)
			out.push(area);
	}
	return out;
}

type Colors = (string | undefined)[][];

function colorsOf(props: TableProps): Colors {
	const { height, width } = sizeOf(props);
	const grid: Colors = Array.from({ length: height }, () => []);
	for (const fill of areas<CellFill>(props.fills, height, width)) {
		if (typeof fill.color !== "string" || !COLOR.test(fill.color)) continue;
		paint(grid, boxOf(fill), fill.color.toLowerCase());
	}
	return grid;
}

function paint(grid: Colors, b: CellBox, color: string | undefined) {
	for (let r = b.r0; r <= b.r1; r++)
		for (let c = b.c0; c <= b.c1; c++) if (grid[r]) grid[r][c] = color;
}

/** The fewest areas that is easy to find: rows of one color, stacked. */
function fillsOf(grid: Colors): CellFill[] {
	const out: CellFill[] = [];
	const open = new Map<string, CellFill>();
	grid.forEach((line, row) => {
		for (let col = 0; col < line.length; ) {
			const color = line[col];
			let end = col + 1;
			while (end < line.length && line[end] === color) end++;
			if (color) {
				const key = `${col}:${end}:${color}`;
				const above = open.get(key);
				if (above && above.row + above.rows === row) above.rows++;
				else {
					const fill = { row, col, rows: 1, cols: end - col, color };
					open.set(key, fill);
					out.push(fill);
				}
			}
			col = end;
		}
	});
	return out;
}

const some = <T>(list: T[]) => (list.length ? list : undefined);

/** What to draw at each place of the grid. */
export interface TableLayout {
	/** The place is under a merged cell, and draws nothing. */
	covered(row: number, col: number): boolean;
	/** The cell that shows at a place: itself, or the merged one over it. */
	at(row: number, col: number): [number, number];
	/** The rows and columns the cell at a place takes. */
	span(row: number, col: number): { rows: number; cols: number };
	fill(row: number, col: number): string | undefined;
	/** In the shaded first row or column. */
	shaded(row: number, col: number): boolean;
	/** The box with every merged cell it touches taken in whole. */
	grow(box: CellBox): CellBox;
	merges: CellArea[];
}

export function tableLayout(props: TableProps): TableLayout {
	const merges = mergesOf(props);
	const colors = props.fills ? colorsOf(props) : [];
	const over = new Map<string, CellArea>();
	for (const area of merges)
		for (let r = 0; r < area.rows; r++)
			for (let c = 0; c < area.cols; c++)
				over.set(`${area.row + r}:${area.col + c}`, area);
	const at = (row: number, col: number): [number, number] => {
		const area = over.get(`${row}:${col}`);
		return area ? [area.row, area.col] : [row, col];
	};
	const headerRow = tableOption(props, "headerRow");
	const headerColumn = tableOption(props, "headerColumn");
	return {
		merges,
		at,
		covered: (row, col) => {
			const [r, c] = at(row, col);
			return r !== row || c !== col;
		},
		span: (row, col) => {
			const { rows, cols } = over.get(`${row}:${col}`) ?? { rows: 1, cols: 1 };
			return { rows, cols };
		},
		fill: (row, col) => colors[row]?.[col],
		shaded: (row, col) =>
			(headerRow && row === 0) || (headerColumn && col === 0),
		grow: (box) => growBox(merges, box),
	};
}

/** With all of every merged cell that is partly in it. */
export function growBox(merges: CellArea[], box: CellBox): CellBox {
	let out = box;
	for (let grown = true; grown; ) {
		grown = false;
		for (const area of merges) {
			const b = boxOf(area);
			if (!meet(out, b)) continue;
			const next = {
				r0: Math.min(out.r0, b.r0),
				r1: Math.max(out.r1, b.r1),
				c0: Math.min(out.c0, b.c0),
				c1: Math.max(out.c1, b.c1),
			};
			if (
				next.r0 !== out.r0 ||
				next.r1 !== out.r1 ||
				next.c0 !== out.c0 ||
				next.c1 !== out.c1
			) {
				out = next;
				grown = true;
			}
		}
	}
	return out;
}

/* ------------------------------------------------------------------ */
/* Changes: each returns the props to update                           */
/* ------------------------------------------------------------------ */

type Change = Partial<TableProps>;

/** One cell out of a box. Its text is that of all of them, a line each. */
export function mergeCells(props: TableProps, box: CellBox): Change {
	const merges = mergesOf(props);
	const b = growBox(merges, box);
	const texts: Run[][] = [];
	for (let r = b.r0; r <= b.r1; r++)
		for (let c = b.c0; c <= b.c1; c++) {
			const cell = props.rows[r]?.[c] ?? [];
			if (textOf(cell)) texts.push(cell);
		}
	const text = normalize(
		texts.flatMap((cell, i) => (i ? [{ text: "\n" }, ...cell] : cell)),
	);
	const colors = colorsOf(props);
	paint(colors, b, colors[b.r0]?.[b.c0]);
	return {
		rows: props.rows.map((row, r) =>
			r < b.r0 || r > b.r1
				? row
				: row.map((cell, c) =>
						c < b.c0 || c > b.c1 ? cell : r === b.r0 && c === b.c0 ? text : [],
					),
		),
		merges: some([
			...merges.filter((area) => !meet(boxOf(area), b)),
			...(b.r0 === b.r1 && b.c0 === b.c1 ? [] : [areaOf(b)]),
		]),
		fills: some(fillsOf(colors)),
	};
}

/** Merged cells in a box become single ones again; the text stays in the first. */
export function splitCells(props: TableProps, box: CellBox): Change {
	return {
		merges: some(mergesOf(props).filter((area) => !meet(boxOf(area), box))),
	};
}

/** A background for the cells of a box, or none. */
export function fillCells(
	props: TableProps,
	box: CellBox,
	color: string | undefined,
): Change {
	const colors = colorsOf(props);
	paint(colors, box, color);
	return { fills: some(fillsOf(colors)) };
}

/** How many cells show in a box: a merged one is one. */
export function countCells(layout: TableLayout, box: CellBox): number {
	let count = 0;
	for (let r = box.r0; r <= box.r1; r++)
		for (let c = box.c0; c <= box.c1; c++) if (!layout.covered(r, c)) count++;
	return count;
}

/** The background the cells of a box have in common. */
export function commonFill(
	layout: TableLayout,
	box: CellBox,
): string | undefined {
	const color = layout.fill(box.r0, box.c0);
	for (let r = box.r0; r <= box.r1; r++)
		for (let c = box.c0; c <= box.c1; c++)
			if (layout.fill(r, c) !== color) return undefined;
	return color;
}

/** Make room for a row or column: areas after it move, one around it grows. */
function shift<T extends CellArea>(list: T[], axis: "row" | "col", at: number) {
	const size = axis === "row" ? "rows" : "cols";
	return list.map((area) =>
		area[axis] >= at
			? { ...area, [axis]: area[axis] + 1 }
			: area[axis] + area[size] > at
				? { ...area, [size]: area[size] + 1 }
				: area,
	);
}

/** Take rows or columns out of areas. */
function cut<T extends CellArea>(
	list: T[],
	axis: "row" | "col",
	from: number,
	to: number,
): T[] {
	const size = axis === "row" ? "rows" : "cols";
	return list.flatMap((area) => {
		const start = area[axis];
		const end = start + area[size] - 1;
		const gone = Math.max(0, Math.min(end, to) - Math.max(start, from) + 1);
		if (gone === area[size]) return [];
		const before = Math.max(0, Math.min(start, to + 1) - from);
		return [{ ...area, [axis]: start - before, [size]: area[size] - gone }];
	});
}

export function insertRow(props: TableProps, at: number): Change {
	const rows = [...props.rows];
	rows.splice(
		at,
		0,
		Array.from({ length: sizeOf(props).width }, () => []),
	);
	return {
		rows,
		merges: some(shift(mergesOf(props), "row", at)),
		fills: some(shift(fillsOf(colorsOf(props)), "row", at)),
	};
}

export function insertColumn(props: TableProps, at: number): Change {
	const align = [...props.align];
	align.splice(at, 0, null);
	return {
		rows: props.rows.map((row) => [...row.slice(0, at), [], ...row.slice(at)]),
		align,
		merges: some(shift(mergesOf(props), "col", at)),
		fills: some(shift(fillsOf(colorsOf(props)), "col", at)),
	};
}

const big = (list: CellArea[]) =>
	some(list.filter((area) => area.rows * area.cols > 1));

/** A merged cell that loses its first row or column keeps its text. */
export function removeRows(
	props: TableProps,
	from: number,
	to: number,
): Change {
	const merges = mergesOf(props);
	const rows = [...props.rows];
	for (const { row, col, rows: height } of merges)
		if (row >= from && row <= to && row + height - 1 > to) {
			rows[to + 1] = [...rows[to + 1]];
			rows[to + 1][col] = props.rows[row][col];
		}
	return {
		rows: rows.filter((_, r) => r < from || r > to),
		merges: big(cut(merges, "row", from, to)),
		fills: some(cut(fillsOf(colorsOf(props)), "row", from, to)),
	};
}

export function removeColumns(
	props: TableProps,
	from: number,
	to: number,
): Change {
	const merges = mergesOf(props);
	const rows = props.rows.map((row) => [...row]);
	for (const { row, col, cols } of merges)
		if (col >= from && col <= to && col + cols - 1 > to)
			rows[row][to + 1] = props.rows[row][col];
	const keep = (_: unknown, c: number) => c < from || c > to;
	return {
		rows: rows.map((row) => row.filter(keep)),
		align: props.align.filter(keep),
		merges: big(cut(merges, "col", from, to)),
		fills: some(cut(fillsOf(colorsOf(props)), "col", from, to)),
	};
}

/** Put a table's cells over those from a place on; the grid grows to fit. */
export function pasteCells(
	props: TableProps,
	row: number,
	col: number,
	pasted: TableProps,
): Change {
	const size = sizeOf(props);
	const add = sizeOf(pasted);
	const height = Math.max(size.height, row + add.height);
	const width = Math.max(size.width, col + add.width);
	const rows = Array.from({ length: height }, (_, y) =>
		Array.from(
			{ length: width },
			(_, x) =>
				pasted.rows[y - row]?.[x - col] ?? props.rows[y]?.[x] ?? ([] as Run[]),
		),
	);
	const b = {
		r0: row,
		r1: row + add.height - 1,
		c0: col,
		c1: col + add.width - 1,
	};
	const colors = colorsOf({ ...props, rows });
	colorsOf(pasted).forEach((line, r) => {
		line.forEach((color, c) => {
			if (color) colors[row + r][col + c] = color;
		});
	});
	return {
		rows,
		align: Array.from({ length: width }, (_, x) => props.align[x] ?? null),
		merges: some([
			...mergesOf(props).filter((area) => !meet(boxOf(area), b)),
			...mergesOf(pasted).map((area) => ({
				...area,
				row: area.row + row,
				col: area.col + col,
			})),
		]),
		fills: some(fillsOf(colors)),
	};
}

/* ------------------------------------------------------------------ */
/* Reading and writing                                                 */
/* ------------------------------------------------------------------ */

/** Only what holds of a table's look, from props of any origin. */
export function cleanLook(props: TableProps): TableLook {
	const merges = some(mergesOf(props));
	const fills = props.fills ? some(fillsOf(colorsOf(props))) : undefined;
	const out: TableLook = { ...(merges && { merges }), ...(fills && { fills }) };
	for (const name of TABLE_OPTION_NAMES)
		if (tableOption(props, name) !== TABLE_OPTIONS[name])
			out[name] = !TABLE_OPTIONS[name];
	return out;
}

/** 0 is A, 26 is AA. */
function columnName(col: number): string {
	let name = "";
	for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26))
		name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
	return name;
}
const writeArea = ({ row, col, rows, cols }: CellArea) => {
	const first = `${columnName(col)}${row + 1}`;
	return rows * cols === 1
		? first
		: `${first}:${columnName(col + cols - 1)}${row + rows}`;
};
/** Areas of merged cells or backgrounds, by the names of their cells. */
export const nameAreas = (list: readonly CellArea[]) =>
	list.map(writeArea).join(" ");
function readCell(name: string): [number, number] | null {
	const m = name.match(/^([A-Z]{1,3})([1-9]\d{0,6})$/);
	if (!m) return null;
	let col = 0;
	for (const letter of m[1]) col = col * 26 + letter.charCodeAt(0) - 64;
	return [Number(m[2]) - 1, col - 1];
}
function readArea(text: string): CellArea | null {
	const [first, last = first] = text.split(":");
	const a = readCell(first);
	const b = readCell(last);
	if (!a || !b || b[0] < a[0] || b[1] < a[1]) return null;
	return areaOf({ r0: a[0], c0: a[1], r1: b[0], c1: b[1] });
}

const WORDS: Record<TableOption, string> = {
	headerRow: "header-row",
	headerColumn: "header-column",
	endBorders: "no-end-borders",
	sideBorders: "no-side-borders",
	innerBorders: "no-inner-borders",
};
const LOOK = /^ {0,3}<!--\s*table:\s*(.*?)\s*-->\s*$/;

/**
 * The line after a Markdown table that says how it looks, or "". Cells have
 * the names spreadsheets give them, and other readers see a comment:
 * `<!-- table: header-row; merge A1:B2; fill #ffd00059 C2 A3:C3 -->`.
 */
export function writeLook(props: TableProps): string {
	const look = cleanLook(props);
	const parts: string[] = TABLE_OPTION_NAMES.filter(
		(name) => look[name] !== undefined,
	).map((name) => WORDS[name]);
	if (look.merges) parts.push(`merge ${look.merges.map(writeArea).join(" ")}`);
	const byColor = new Map<string, string[]>();
	for (const fill of look.fills ?? []) {
		const list = byColor.get(fill.color) ?? [];
		list.push(writeArea(fill));
		byColor.set(fill.color, list);
	}
	for (const [color, list] of byColor)
		parts.push(`fill ${color} ${list.join(" ")}`);
	return parts.length ? `<!-- table: ${parts.join("; ")} -->` : "";
}

/**
 * Cells by their names, some of them apart by spaces: `B2`, `A1:C1`, and whole
 * columns and rows, `B`, `2:3`. Null where one is not in a table of this size.
 */
export function boxesNamed(
	names: string,
	height: number,
	width: number,
): CellBox[] | null {
	const boxes: CellBox[] = [];
	for (const name of names
		.toUpperCase()
		.split(/[\s,;]+/)
		.filter(Boolean)) {
		const [first, last = first, ...more] = name.split(":");
		const end = (part: string, far: boolean): [number, number] | null => {
			if (/^\d+$/.test(part)) return [Number(part) - 1, far ? width - 1 : 0];
			if (/^[A-Z]+$/.test(part)) {
				const cell = readCell(`${part}1`);
				return cell && [far ? height - 1 : 0, cell[1]];
			}
			return readCell(part);
		};
		const a = end(first, false);
		const b = end(last, true);
		if (!a || !b || more.length) return null;
		const [r0, r1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
		const [c0, c1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
		if (r0 < 0 || r1 >= height || c1 >= width) return null;
		boxes.push({ r0, r1, c0, c1 });
	}
	return boxes.length ? boxes : null;
}

/** What a table's last cell is called: `C4`. */
export const lastCell = (height: number, width: number) =>
	`${columnName(width - 1)}${height}`;

/** The look in such a line; null when it is another line. */
export function readLook(line: string | undefined): TableLook | null {
	const body = line?.match(LOOK)?.[1];
	if (body === undefined) return null;
	const out: TableLook = {};
	for (const part of body.split(";")) {
		const [word, ...rest] = part.trim().split(/\s+/);
		const option = TABLE_OPTION_NAMES.find((name) => WORDS[name] === word);
		if (option) out[option] = !TABLE_OPTIONS[option];
		const list = (from: string[]) =>
			from.map(readArea).filter((area): area is CellArea => Boolean(area));
		if (word === "merge") out.merges = [...(out.merges ?? []), ...list(rest)];
		if (word === "fill" && rest[0])
			out.fills = [
				...(out.fills ?? []),
				...list(rest.slice(1)).map((area) => ({ ...area, color: rest[0] })),
			];
	}
	return out;
}
