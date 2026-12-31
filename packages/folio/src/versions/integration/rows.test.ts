import { describe, expect, it } from "vitest";
import type { BlockChange } from "../diff";
import { type CompareSide, type Comparison, invertComparison } from "./compare";
import { buildRows, type CompareRow, splitRow } from "./rows";

function side(ids: string[]): CompareSide {
	return {
		version: null,
		root: { hash: ids.join(), count: ids.length },
		entries: ids.map((id) => ({ id, hash: `h:${id}` })),
		blocks: null,
	};
}

const ids = (prefix: string, count: number) =>
	Array.from({ length: count }, (_, i) => `${prefix}${i}`);

function at(ids: string[], id: string) {
	return { id, hash: `h:${id}`, index: ids.indexOf(id) };
}

function comparison(
	before: string[],
	after: string[],
	changes: BlockChange[],
): Pick<Comparison, "base" | "target" | "changes"> {
	return { base: side(before), target: side(after), changes };
}

/** Rows as short strings: `id` for unchanged, `kind:id`, or `fold from-to`. */
function describeRows(rows: CompareRow[], base: string[], target: string[]) {
	return rows.map((row) => {
		if (row.kind === "fold") return `fold ${row.from}-${row.to}`;
		const id = row.side === "base" ? base[row.index] : target[row.index];
		return row.status === "unchanged" ? id : `${row.status}:${id}`;
	});
}

describe("compare rows", () => {
	it("keeps the text that a change lies over, also with only the changes", () => {
		const blocks = ids("t", 20);
		const added = (id: string): BlockChange => ({
			kind: "added",
			after: at(blocks, id),
		});
		const changes = comparison(blocks, blocks, [added("t3"), added("t15")]);
		const reach = (change: BlockChange) =>
			change.kind === "added" && change.after.id === "t3" ? 4 : 0;
		const shown = (onlyChanges: boolean) =>
			describeRows(
				buildRows(changes, { reach, onlyChanges }).rows,
				blocks,
				blocks,
			);
		expect(shown(false)).toEqual([
			"t0",
			"t1",
			"t2",
			"added:t3",
			...["t4", "t5", "t6", "t7"],
			"fold 8-13",
			"t13",
			"t14",
			"added:t15",
			...["t16", "t17", "t18", "t19"],
		]);
		expect(shown(true)).toEqual([
			"added:t3",
			...["t4", "t5", "t6", "t7"],
			"added:t15",
		]);
	});

	it("folds unchanged runs around a change, keeping two blocks of context", () => {
		const blocks = ids("t", 20);
		const model = buildRows(
			comparison(blocks, blocks, [
				{
					kind: "modified",
					before: at(blocks, "t10"),
					after: at(blocks, "t10"),
					moved: false,
				},
			]),
		);
		expect(describeRows(model.rows, blocks, blocks)).toEqual([
			"fold 0-8",
			"t8",
			"t9",
			"modified:t10",
			"t11",
			"t12",
			"fold 13-20",
		]);
		expect(model.changes).toEqual([3]);
		expect(model.indexOfKey.get("t:t10")).toBe(3);
	});

	it("expands a fold the user opened", () => {
		const blocks = ids("t", 20);
		const model = buildRows(
			comparison(blocks, blocks, [
				{
					kind: "modified",
					before: at(blocks, "t10"),
					after: at(blocks, "t10"),
					moved: false,
				},
			]),
			{ expanded: new Set(["fold:t0"]) },
		);
		expect(describeRows(model.rows, blocks, blocks).slice(0, 11)).toEqual([
			...ids("t", 10),
			"modified:t10",
		]);
	});

	it("places removed blocks after their nearest kept predecessor", () => {
		const before = ids("p", 10);
		const after = before.filter((id) => id !== "p5" && id !== "p0");
		const model = buildRows(
			comparison(before, after, [
				{ kind: "removed", before: at(before, "p0") },
				{ kind: "removed", before: at(before, "p5") },
			]),
		);
		expect(describeRows(model.rows, before, after)).toEqual([
			"removed:p0",
			"p1",
			"p2",
			"p3",
			"p4",
			"removed:p5",
			"p6",
			"p7",
			"p8",
			"p9",
		]);
		expect(model.changes).toEqual([0, 5]);
	});

	it("shows moved and added blocks at their new position", () => {
		const before = ids("p", 6);
		const after = ["p0", "p1", "p5", "p2", "new", "p3", "p4"];
		const model = buildRows(
			comparison(before, after, [
				{ kind: "moved", before: at(before, "p5"), after: at(after, "p5") },
				{ kind: "added", after: at(after, "new") },
			]),
		);
		expect(describeRows(model.rows, before, after)).toEqual([
			"p0",
			"p1",
			"moved:p5",
			"p2",
			"added:new",
			"p3",
			"p4",
		]);
	});

	it("folds a document without changes into one run", () => {
		const blocks = ids("t", 50);
		const model = buildRows(comparison(blocks, blocks, []));
		expect(describeRows(model.rows, blocks, blocks)).toEqual(["fold 0-50"]);
		expect(model.changes).toEqual([]);
	});

	it("leaves unchanged blocks out when only changes are shown", () => {
		const before = ids("p", 12);
		const after = before.filter((id) => id !== "p5").concat("new");
		const model = buildRows(
			comparison(before, after, [
				{ kind: "removed", before: at(before, "p5") },
				{ kind: "added", after: at(after, "new") },
			]),
			{ onlyChanges: true },
		);
		expect(describeRows(model.rows, before, after)).toEqual([
			"removed:p5",
			"added:new",
		]);
		expect(model.changes).toEqual([0, 1]);
	});

	it("aligns side-by-side cells: empty opposite added and removed blocks", () => {
		const before = ["p0", "p1", "p2", "p3", "gone"];
		const after = ["p0", "p2", "p1", "p3", "new"];
		const changes: BlockChange[] = [
			{ kind: "moved", before: at(before, "p1"), after: at(after, "p1") },
			{
				kind: "modified",
				before: at(before, "p3"),
				after: at(after, "p3"),
				moved: false,
			},
			{ kind: "removed", before: at(before, "gone") },
			{ kind: "added", after: at(after, "new") },
		];
		const model = buildRows(comparison(before, after, changes));
		const cell = (c: ReturnType<typeof splitRow>["left"]) =>
			c ? `${c.mark}${(c.side === "base" ? before : after)[c.index]}` : "·";
		const split = model.rows.map((row) => {
			if (row.kind !== "block") return "fold";
			const { left, right } = splitRow(row);
			return `${cell(left)} | ${cell(right)}`;
		});
		expect(split).toEqual([
			"p0 | p0",
			"p2 | p2",
			"↕p1 | ↕p1",
			"~p3 | ~p3",
			"−gone | ·",
			"· | +new",
		]);
	});

	it("reads a comparison the other way after inverting it", () => {
		const before = ["p0", "gone"];
		const after = ["p0", "new"];
		const inverted = invertComparison({
			...comparison(before, after, [
				{ kind: "removed", before: at(before, "gone") },
				{ kind: "added", after: at(after, "new") },
			]),
		} as Comparison);
		expect(describeRows(buildRows(inverted).rows, after, before)).toEqual([
			"p0",
			"removed:new",
			"added:gone",
		]);
	});
});
