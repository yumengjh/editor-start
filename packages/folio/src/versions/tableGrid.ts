import type { Run } from "../model/types";
import { type CanonicalBlock, canonicalJson, tableRows } from "./canonical";
import { diffInline, type InlineEdit } from "./inlineDiff";

/** A row or a column of both tables together: where it was, and where it is. */
export interface GridLine {
	before: number | null;
	after: number | null;
}

export type GridCell =
	| { kind: "equal"; runs: Run[] }
	| { kind: "added"; runs: Run[] }
	| { kind: "removed"; runs: Run[] }
	| { kind: "modified"; edits: InlineEdit[] }
	/** Of a row that is gone, in a column that is new; or the other way round. */
	| { kind: "none" };

export interface TableGrid {
	rows: GridLine[];
	columns: GridLine[];
	cells: GridCell[][];
	/** Which row and column is which was found out; else it goes by place. */
	matched: boolean;
}

/** A bit more than half: two that have nothing in common stay side by side. */
const GAP = 0.51;
/** More than this is compared place by place. */
const MOST = 40_000;

/** Which one is which, in order: what is gone, what is new, and what is still there. */
function align(
	before: number,
	after: number,
	/** How different two are, from 0 to 1. */
	apart: ((before: number, after: number) => number) | null,
): GridLine[] {
	if (!apart || before === after || before * after > MOST)
		return Array.from({ length: Math.max(before, after) }, (_, i) => ({
			before: i < before ? i : null,
			after: i < after ? i : null,
		}));
	const wide = after + 1;
	const costs = new Float64Array((before + 1) * wide);
	const match = new Float64Array(before * after);
	const from = (i: number, j: number) => costs[i * wide + j];
	for (let i = before; i >= 0; i--)
		for (let j = after; j >= 0; j--) {
			if (i === before || j === after) {
				costs[i * wide + j] = (before - i + after - j) * GAP;
				continue;
			}
			match[i * after + j] = apart(i, j) + from(i + 1, j + 1);
			costs[i * wide + j] = Math.min(
				match[i * after + j],
				GAP + from(i + 1, j),
				GAP + from(i, j + 1),
			);
		}
	const lines: GridLine[] = [];
	for (let i = 0, j = 0; i < before || j < after; ) {
		if (i < before && j < after && match[i * after + j] <= from(i, j))
			lines.push({ before: i++, after: j++ });
		else if (i < before && (j === after || GAP + from(i + 1, j) <= from(i, j)))
			lines.push({ before: i++, after: null });
		else lines.push({ before: null, after: j++ });
	}
	return lines;
}

const widthOf = (rows: Run[][][]) =>
	rows.reduce((most, row) => Math.max(most, row.length), 0);

/** The part of so many that is different. */
function share(count: number, differs: (i: number) => boolean) {
	let different = 0;
	for (let i = 0; i < count; i++) if (differs(i)) different++;
	return count ? different / count : 0;
}

const merged = ({ props }: CanonicalBlock) =>
	Array.isArray(props.merges) && props.merges.length > 0;

/**
 * Two states of a table as one. `diffBlock` compares it place by place; here a
 * row or column that was put in or taken out is that, and those after it only
 * moved. With merged cells it is by place as well: they do not come apart.
 */
export function tableGrid(
	before: CanonicalBlock,
	after: CanonicalBlock,
): TableGrid {
	const old = tableRows(before) ?? [];
	const now = tableRows(after) ?? [];
	const keysOf = (rows: Run[][][]) =>
		rows.map((row) => row.map((cell) => canonicalJson(cell)));
	const oldKeys = keysOf(old);
	const nowKeys = keysOf(now);
	const free = !merged(before) && !merged(after);
	// With other rows only the first one says which column it is.
	const depth = old.length === now.length ? old.length : 1;
	const columns = align(
		widthOf(old),
		widthOf(now),
		free
			? (a, b) => share(depth, (r) => oldKeys[r]?.[a] !== nowKeys[r]?.[b])
			: null,
	);
	const kept = columns.flatMap(({ before, after }) =>
		before === null || after === null ? [] : [[before, after]],
	);
	const rows = align(
		old.length,
		now.length,
		free
			? (a, b) =>
					share(
						kept.length,
						(i) => oldKeys[a][kept[i][0]] !== nowKeys[b][kept[i][1]],
					)
			: null,
	);
	const cells = rows.map((row) =>
		columns.map((column): GridCell => {
			const was = row.before !== null && column.before !== null;
			const is = row.after !== null && column.after !== null;
			const left = was ? (old[row.before ?? 0][column.before ?? 0] ?? []) : [];
			const right = is ? (now[row.after ?? 0][column.after ?? 0] ?? []) : [];
			if (!was) return is ? { kind: "added", runs: right } : { kind: "none" };
			if (!is) return { kind: "removed", runs: left };
			if (
				oldKeys[row.before ?? 0][column.before ?? 0] ===
				nowKeys[row.after ?? 0][column.after ?? 0]
			)
				return { kind: "equal", runs: right };
			const edits = diffInline(left, right);
			return edits.some(({ kind }) => kind !== "equal")
				? { kind: "modified", edits }
				: { kind: "equal", runs: right };
		}),
	);
	return { rows, columns, cells, matched: free };
}
