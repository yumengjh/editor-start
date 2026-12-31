import type { BlockChange } from "../diff";
import type { Comparison } from "./compare";

export type RowStatus =
	| "unchanged"
	| "added"
	| "removed"
	| "modified"
	| "moved";

/**
 * One row of the compare view, in the target's order. Removed blocks come
 * from the base side, right after the nearest earlier block both sides keep.
 */
export type CompareRow =
	| {
			kind: "block";
			key: string;
			status: RowStatus;
			side: "base" | "target";
			/** Index in that side's entries. */
			index: number;
			change?: BlockChange;
	  }
	| {
			kind: "fold";
			key: string;
			/** Hidden unchanged target blocks: entries [from, to). */
			from: number;
			to: number;
	  };

export interface RowModel {
	rows: CompareRow[];
	/** Indexes of the rows that show a change, in order. */
	changes: number[];
	/** Row index by key. */
	indexOfKey: Map<string, number>;
}

export interface RowOptions {
	/** Unchanged blocks shown around each change. Default 2. */
	context?: number;
	/** Fold runs of at least this many hidden blocks. Default 4. */
	minFold?: number;
	/** Keys of the folds the user expanded. */
	expanded?: ReadonlySet<string>;
	/** Index of a target block by id (default: a map built on demand). */
	indexOf?: (id: string) => number;
	/** Leave unchanged blocks out entirely: no context, no folds. */
	onlyChanges?: boolean;
	/**
	 * How many blocks after a change it is drawn over: they are there in any
	 * case, for without them it lies over nothing. Default 0.
	 */
	reach?: (change: BlockChange) => number;
}

function statusOf(change: BlockChange): RowStatus {
	if (change.kind === "modified") return "modified";
	return change.kind;
}

/**
 * Lay out a comparison as rows: every change, a few unchanged blocks of
 * context around each, and folds for the runs of unchanged blocks between.
 * Costs one pass over the target's entries.
 */
export function buildRows(
	comparison: Pick<Comparison, "base" | "target" | "changes">,
	options: RowOptions = {},
): RowModel {
	const { base, target, changes } = comparison;
	const context = options.context ?? 2;
	const minFold = options.minFold ?? 4;
	const expanded = options.expanded;
	let targetIndex = options.indexOf;
	if (!targetIndex) {
		let map: Map<string, number> | null = null;
		targetIndex = (id) => {
			if (!map) {
				map = new Map();
				for (let i = 0; i < target.entries.length; i++)
					map.set(target.entries[i].id, i);
			}
			return map.get(id) ?? -1;
		};
	}

	const atTarget = new Map<number, BlockChange>();
	const removedAt = new Set<number>();
	const movedFrom = new Set<number>();
	const keptAt = new Map<number, number>();
	const removed: Array<Extract<BlockChange, { kind: "removed" }>> = [];
	for (const change of changes) {
		if (change.kind === "removed") {
			removed.push(change);
			removedAt.add(change.before.index);
			continue;
		}
		atTarget.set(change.after.index, change);
		if (change.kind === "added") continue;
		const moved =
			change.kind === "moved" || (change.kind === "modified" && change.moved);
		if (moved) movedFrom.add(change.before.index);
		else keptAt.set(change.before.index, change.after.index);
	}
	removed.sort((a, b) => a.before.index - b.before.index);

	// Removed blocks follow the nearest earlier base block that stays in place.
	const removedAfter = new Map<number, BlockChange[]>();
	for (const change of removed) {
		let anchor = -1;
		for (let j = change.before.index - 1; j >= 0; j--) {
			if (removedAt.has(j) || movedFrom.has(j)) continue;
			anchor = keptAt.get(j) ?? targetIndex(base.entries[j].id);
			if (anchor >= 0) break;
		}
		const group = removedAfter.get(anchor);
		if (group) group.push(change);
		else removedAfter.set(anchor, [change]);
	}

	const rows: CompareRow[] = [];
	const changeRows: number[] = [];
	const entries = target.entries;
	let down = 0;
	const pushChange = (change: BlockChange) => {
		down = Math.max(down, options.reach?.(change) ?? 0);
		changeRows.push(rows.length);
		if (change.kind === "removed") {
			rows.push({
				kind: "block",
				key: `b:${change.before.id}`,
				status: "removed",
				side: "base",
				index: change.before.index,
				change,
			});
		} else {
			rows.push({
				kind: "block",
				key: `t:${change.after.id}`,
				status: statusOf(change),
				side: "target",
				index: change.after.index,
				change,
			});
		}
	};
	const pushUnchanged = (from: number, to: number) => {
		for (let i = from; i < to; i++)
			rows.push({
				kind: "block",
				key: `t:${entries[i].id}`,
				status: "unchanged",
				side: "target",
				index: i,
			});
	};
	/** Unchanged blocks [from, to), with changes on the given sides. */
	const flush = (from: number, to: number, before: boolean, after: boolean) => {
		if (from >= to) return;
		const under = down;
		down = 0;
		if (options.onlyChanges) {
			pushUnchanged(from, Math.min(from + under, to));
			return;
		}
		const head = before ? Math.min(Math.max(context, under), to - from) : 0;
		const tail = after ? Math.min(context, to - from - head) : 0;
		const hidden = to - from - head - tail;
		const key = `fold:${entries[from + head]?.id}`;
		if (hidden < minFold || expanded?.has(key)) {
			pushUnchanged(from, to);
			return;
		}
		pushUnchanged(from, from + head);
		rows.push({ kind: "fold", key, from: from + head, to: to - tail });
		pushUnchanged(to - tail, to);
	};

	for (const change of removedAfter.get(-1) ?? []) pushChange(change);
	let run = 0;
	for (let t = 0; t < entries.length; t++) {
		const change = atTarget.get(t);
		const group = removedAfter.get(t);
		if (change) {
			flush(run, t, rows.length > 0, true);
			pushChange(change);
			run = t + 1;
		} else if (group) {
			flush(run, t + 1, rows.length > 0, true);
			run = t + 1;
		}
		if (group) for (const removedChange of group) pushChange(removedChange);
	}
	flush(run, entries.length, rows.length > 0, false);

	const indexOfKey = new Map<string, number>();
	for (let i = 0; i < rows.length; i++) indexOfKey.set(rows[i].key, i);
	return { rows, changes: changeRows, indexOfKey };
}

/** What one side of a side-by-side row shows. */
export interface SplitCell {
	side: "base" | "target";
	/** Index in that side's entries. */
	index: number;
	/** Mark: "+" added, "−" removed, "~" modified, "↕" moved, "" unchanged. */
	mark: string;
}

/**
 * A row of the compare view split in two columns: the base on the left, the
 * target on the right. Added blocks leave the left empty, removed blocks the
 * right; modified and moved blocks show their old state on the left.
 */
export function splitRow(row: Extract<CompareRow, { kind: "block" }>): {
	left: SplitCell | null;
	right: SplitCell | null;
} {
	const { status, change } = row;
	if (status === "removed")
		return { left: { side: "base", index: row.index, mark: "−" }, right: null };
	if (status === "added")
		return {
			left: null,
			right: { side: "target", index: row.index, mark: "+" },
		};
	if (change && change.kind !== "added" && change.kind !== "removed") {
		const mark = status === "moved" ? "↕" : "~";
		return {
			left: { side: "base", index: change.before.index, mark },
			right: { side: "target", index: row.index, mark },
		};
	}
	const cell: SplitCell = { side: row.side, index: row.index, mark: "" };
	return { left: cell, right: cell };
}
