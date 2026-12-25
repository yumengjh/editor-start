import { describe, expect, it } from "vitest";
import type { Block } from "../../model/types";
import {
	cellName,
	putLineBack,
	type WasInTable,
	type WasLine,
	wasInTable,
} from "./was";

const table = (text: string): Block => ({
	id: "t",
	type: "table",
	props: {
		rows: text
			.split("\n")
			.map((row) =>
				row.split("|").map((cell) => (cell ? [{ text: cell }] : [])),
			),
		align: [],
	},
});
const say = (was: WasInTable) =>
	was.kind === "cell"
		? `${was.row}:${was.column} ${was.edits
				.filter(({ kind }) => kind !== "insert")
				.map(({ text }) => text)
				.join("")}`
		: `${was.kind} ${was.texts.join(",")}`;
const gone = (before: string, after: string) =>
	wasInTable(table(before), table(after)).map(say);

const base = "what|who|state\napi|Lin|going\npage|Wang|open\ntest|Zhao|open";

describe("wasInTable", () => {
	it("has each cell by itself, where it is now", () => {
		expect(
			gone(base, "what|who|state\napi|Lin|done\npage|Li|open\ntest|Zhao|open"),
		).toEqual(["1:2 going", "2:1 Wang"]);
	});

	it("says nothing where words were only added", () => {
		expect(gone("a|b\none|", "a|b\none more|two")).toEqual([]);
	});

	it("takes a row or a column that is gone as one, wherever it was", () => {
		expect(
			gone(base, "what|who|state\npage|Wang|done\ntest|Zhao|open"),
		).toEqual(["row api,Lin,going", "1:2 open"]);
		expect(gone(base, "what|state\napi|going\npage|open\ntest|shut")).toEqual([
			"3:1 open",
			"column who,Lin,Wang,Zhao",
		]);
		expect(gone(base, "what|state\napi|going\ntest|open")).toEqual([
			"row page,Wang,open",
			"column who,Lin,Wang,Zhao",
		]);
	});

	it("does not take what moved down below a new row for changed", () => {
		expect(
			gone(
				base,
				"what|who|state\nnew|Sun|open\napi|Lin|done\npage|Wang|open\ntest|Zhao|open",
			),
		).toEqual(["2:2 going"]);
	});
});

describe("putLineBack", () => {
	const lines = (before: Block, after: Block) =>
		wasInTable(before, after).filter(
			(was): was is WasLine => was.kind !== "cell",
		);
	const back = (before: Block, after: Block, was: WasLine): Block => ({
		...after,
		props: { ...after.props, ...putLineBack(before, after, was) },
	});
	const text = (block: Block) =>
		(block.props.rows as { text: string }[][][])
			.map((row) => row.map((cell) => cell[0]?.text ?? "").join("|"))
			.join("\n");

	it("puts a row back where it was, and leaves the rest as it is now", () => {
		const before = table(base);
		for (const [now, then] of [
			[
				"what|who|state\npage|Wang|done\ntest|Zhao|open",
				"what|who|state\napi|Lin|going\npage|Wang|done\ntest|Zhao|open",
			],
			["api|Lin|going\npage|Wang|open\ntest|Zhao|open", base],
			["what|who|state\napi|Lin|going\npage|Wang|open", base],
		]) {
			const after = table(now);
			const [was, ...more] = lines(before, after);
			expect(more).toEqual([]);
			expect(text(back(before, after, was))).toBe(then);
		}
	});

	it("puts several back one by one, in any order", () => {
		const before = table(base);
		const after = table("what|who|state\ntest|Zhao|open");
		for (const first of [0, 1]) {
			const once = back(before, after, lines(before, after)[first]);
			const [left, ...more] = lines(before, once);
			expect(more).toEqual([]);
			expect(text(back(before, once, left))).toBe(base);
		}
	});

	it("puts a column back with its alignment and backgrounds", () => {
		const before = table(base);
		before.props.align = ["left", "center", "right"];
		before.props.fills = [
			{ row: 0, col: 1, rows: 4, cols: 1, color: "#ffeeaa" },
		];
		const after = table("what|state\napi|going\npage|open\ntest|open");
		after.props.align = ["left", "right"];
		const again = back(before, after, lines(before, after)[0]);
		expect(text(again)).toBe(base);
		expect(again.props.align).toEqual(before.props.align);
		expect(again.props.fills).toEqual(before.props.fills);
	});

	it("does not offer it with merged cells: which one is gone is not known", () => {
		const before = table(base);
		before.props.merges = [{ row: 1, col: 0, rows: 1, cols: 2 }];
		const after = table("what|who|state\npage|Wang|open\ntest|Zhao|open");
		expect(lines(before, after).map(({ back }) => back)).toEqual([false]);
	});

	it("says so when it was empty", () => {
		expect(gone("a|b\n|\nc|d", "a|b\nc|d")).toEqual(["row "]);
	});
});

describe("cellName", () => {
	it("is the first of the row and the head of the column, if that is clear", () => {
		expect(cellName(table(base), 1, 2)).toEqual(["api", "state"]);
		expect(cellName(table(base), 0, 2)).toBeNull();
		expect(cellName(table(base), 1, 0)).toBeNull();
		expect(cellName(table("|b|b\none|x|y"), 1, 2)).toBeNull();
		expect(cellName(table("a|b\n|x"), 1, 1)).toBeNull();
		expect(cellName(table("a|b\none|x\none|y"), 1, 1)).toBeNull();
	});
});
