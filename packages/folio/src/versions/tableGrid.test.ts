import { describe, expect, it } from "vitest";
import type { CanonicalBlock } from "./canonical";
import { tableGrid } from "./tableGrid";

const table = (text: string, props = {}): CanonicalBlock => ({
	type: "table",
	props: {
		rows: text
			.split("\n")
			.map((row) =>
				row.split("|").map((cell) => (cell ? [{ text: cell }] : [])),
			),
		...props,
	},
});
const SIGNS = { equal: "", added: "+", removed: "-", modified: "~", none: "/" };
/** Each cell with a sign, and the words it has now, or had. */
const draw = (before: CanonicalBlock, after: CanonicalBlock) =>
	tableGrid(before, after).cells.map((row) =>
		row
			.map((cell) => {
				const text =
					cell.kind === "none"
						? ""
						: cell.kind === "modified"
							? cell.edits
									.filter(({ kind }) => kind !== "delete")
									.map(({ text }) => text)
									.join("")
							: cell.runs.map(({ text }) => text).join("");
				return SIGNS[cell.kind] + text;
			})
			.join("|"),
	);

const base = "a|b|c\n1|x|p\n2|y|q\n3|z|r";

describe("tableGrid", () => {
	it("compares by place where the size is the same", () => {
		expect(draw(table(base), table("a|b|c\n1|x|new\n9|8|7\n3|z|r"))).toEqual([
			"a|b|c",
			"1|x|~new",
			"~9|~8|~7",
			"3|z|r",
		]);
	});

	it("tells a row that was put in or taken out from those that only moved", () => {
		expect(draw(table(base), table("a|b|c\n2|y|q\n3|z|new"))).toEqual([
			"a|b|c",
			"-1|-x|-p",
			"2|y|q",
			"3|z|~new",
		]);
		expect(
			draw(table(base), table("a|b|c\n0|w|o\n1|x|p\n2|y|q\n3|z|r")),
		).toEqual(["a|b|c", "+0|+w|+o", "1|x|p", "2|y|q", "3|z|r"]);
	});

	it("and a column", () => {
		expect(draw(table(base), table("a|c\n1|p\n2|new\n3|r"))).toEqual([
			"a|-b|c",
			"1|-x|p",
			"2|-y|~new",
			"3|-z|r",
		]);
		expect(draw(table(base), table("a|b|new|c\n1|x|!|p\n3|z|!|r"))).toEqual([
			"a|b|+new|c",
			"1|x|+!|p",
			"-2|-y|/|-q",
			"3|z|+!|r",
		]);
	});

	it("is by place where cells are merged", () => {
		const merges = [{ row: 1, col: 0, rows: 1, cols: 2 }];
		expect(
			draw(table(base, { merges }), table("a|b|c\n2|y|q\n3|z|r", { merges })),
		).toEqual(["a|b|c", "~2|~y|~q", "~3|~z|~r", "-3|-z|-r"]);
	});
});
