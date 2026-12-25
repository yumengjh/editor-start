import { textOf } from "../../model/inline";
import {
	fillCells,
	insertColumn,
	insertRow,
	type TableProps,
	tableLayout,
} from "../../model/table";
import type { Block } from "../../model/types";
import { tableRows } from "../../versions/canonical";
import type { InlineEdit } from "../../versions/inlineDiff";
import {
	type GridCell,
	type GridLine,
	tableGrid,
} from "../../versions/tableGrid";

/** What a table had and has no longer: words of a cell, or a whole row or column. */
export type WasInTable =
	/** Where the cell is now. */
	{ kind: "cell"; row: number; column: number; edits: InlineEdit[] } | WasLine;

export interface WasLine {
	kind: "row" | "column";
	/** Which one it was. */
	was: number;
	/** The one that is there now, or the end. */
	at: number;
	texts: string[];
	/** It can be put back by itself: it is known which one is gone. */
	back: boolean;
}

/** To know it again. */
export const lineKey = ({ kind, was }: WasLine) => `${kind} ${was}`;

/** Where a line that is gone would be now: after the last one before it that is still there. */
const placeIn = (lines: GridLine[], i: number) => {
	for (let at = i - 1; at >= 0; at--) {
		const { after } = lines[at];
		if (after !== null) return after + 1;
	}
	return 0;
};

/**
 * What is gone from a table, by the cells it was in. A row that is gone is one
 * thing, wherever it was.
 */
export function wasInTable(before: Block, after: Block): WasInTable[] {
	const { rows, columns, cells, matched: back } = tableGrid(before, after);
	const texts = (line: GridCell[]) =>
		line
			.map((cell) => (cell.kind === "removed" ? textOf(cell.runs).trim() : ""))
			.filter(Boolean);
	const out: WasInTable[] = [];
	rows.forEach(({ before: was, after: row }, r) => {
		if (row === null) {
			if (was !== null)
				out.push({
					kind: "row",
					was,
					at: placeIn(rows, r),
					texts: texts(cells[r]),
					back,
				});
			return;
		}
		columns.forEach(({ after: column }, c) => {
			const cell = cells[r][c];
			// Where words were only added there is nothing to say.
			if (
				column !== null &&
				cell.kind === "modified" &&
				cell.edits.some(({ kind }) => kind === "delete")
			)
				out.push({ kind: "cell", row, column, edits: cell.edits });
		});
	});
	columns.forEach(({ before: was, after: column }, c) => {
		if (column === null && was !== null)
			out.push({
				kind: "column",
				was,
				at: placeIn(columns, c),
				texts: texts(cells.map((row) => row[c])),
				back,
			});
	});
	return out;
}

/** The table with a row or column that is gone where it was: its text, backgrounds and alignment. */
export function putLineBack(
	before: Block,
	after: Block,
	{ kind, was, at }: WasLine,
): Partial<TableProps> {
	const old = before.props as TableProps;
	const { fill } = tableLayout(old);
	const row = kind === "row";
	let props = after.props as TableProps;
	props = { ...props, ...(row ? insertRow : insertColumn)(props, at) };
	const grid = tableGrid(before, after);
	const rows = props.rows.map((cells) => [...cells]);
	const cellsOf = tableRows(before) ?? [];
	if (!row) {
		props.align = [...props.align];
		props.align[at] = old.align[was] ?? null;
	}
	for (const line of row ? grid.columns : grid.rows) {
		if (line.before === null || line.after === null) continue;
		const [r, c] = row ? [at, line.after] : [line.after, at];
		const [fromR, fromC] = row ? [was, line.before] : [line.before, was];
		rows[r][c] = cellsOf[fromR]?.[fromC] ?? [];
		props = {
			...props,
			...fillCells(props, { r0: r, r1: r, c0: c, c1: c }, fill(fromR, fromC)),
		};
	}
	return { rows, align: props.align, merges: props.merges, fills: props.fills };
}

/**
 * What one calls a cell: the first one of its row, and the head of its column.
 * Null where these do not say which one it is, or it is one of them.
 */
export function cellName(
	block: Block,
	row: number,
	column: number,
): [string, string] | null {
	if (!row || !column) return null;
	const rows = tableRows(block) ?? [];
	const heads = (rows[0] ?? []).map((cell) => textOf(cell).trim());
	const firsts = rows.map((cells) => textOf(cells[0]).trim());
	const alone = (all: string[], at: number) =>
		Boolean(all[at]) && all.indexOf(all[at]) === all.lastIndexOf(all[at]);
	const { covered } = tableLayout(block.props as TableProps);
	return alone(firsts, row) &&
		alone(heads, column) &&
		!covered(row, 0) &&
		!covered(0, column)
		? [firsts[row], heads[column]]
		: null;
}
