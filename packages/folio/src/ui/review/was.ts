import { textOf } from "../../model/inline";
import { type TableProps, tableLayout } from "../../model/table";
import type { Block } from "../../model/types";
import { tableRows } from "../../versions/canonical";
import type { InlineEdit } from "../../versions/inlineDiff";
import { type GridCell, tableGrid } from "../../versions/tableGrid";

/** What a table had and has no longer: words of a cell, or a whole row or column. */
export type WasInTable =
	/** Where the cell is now. */
	| { kind: "cell"; row: number; column: number; edits: InlineEdit[] }
	| { kind: "row" | "column"; texts: string[] };

/**
 * What is gone from a table, by the cells it was in. A row that is gone is one
 * thing, wherever it was.
 */
export function wasInTable(before: Block, after: Block): WasInTable[] {
	const { rows, columns, cells } = tableGrid(before, after);
	const texts = (line: GridCell[]) =>
		line
			.map((cell) => (cell.kind === "removed" ? textOf(cell.runs).trim() : ""))
			.filter(Boolean);
	const out: WasInTable[] = [];
	rows.forEach(({ after: row }, r) => {
		if (row === null) {
			out.push({ kind: "row", texts: texts(cells[r]) });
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
	columns.forEach(({ after: column }, c) => {
		if (column === null)
			out.push({ kind: "column", texts: texts(cells.map((row) => row[c])) });
	});
	return out.filter((was) => was.kind === "cell" || was.texts.length);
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
