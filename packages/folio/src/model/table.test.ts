import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import {
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
	toFencedJson,
} from "../markdown";
import { textOf } from "./inline";
import { createBlock } from "./schema";
import {
	fillCells,
	insertColumn,
	insertRow,
	mergeCells,
	pasteCells,
	removeColumns,
	removeRows,
	splitCells,
	type TableProps,
	tableLayout,
	toggleTableOption,
	writeLook,
} from "./table";

const YELLOW = "#ffd00059";
const RED = "#f5444433";
/** `a1 b1 / a2 b2`: each cell says where it is. */
const grid = (rows: number, cols: number, more = {}): TableProps => ({
	rows: Array.from({ length: rows }, (_, r) =>
		Array.from({ length: cols }, (_, c) => [
			{ text: `${"abcdef"[c]}${r + 1}` },
		]),
	),
	align: Array.from({ length: cols }, () => null),
	...more,
});
const box = (r0: number, c0: number, r1 = r0, c1 = c0) => ({ r0, c0, r1, c1 });
const on = (props: TableProps, ...changes: Partial<TableProps>[]) =>
	Object.assign({}, props, ...changes) as TableProps;
const texts = (props: TableProps) =>
	props.rows.map((row) => row.map((cell) => textOf(cell)).join(" ")).join("/");
const roundTrip = (props: TableProps) => {
	const [block, ...rest] = parseMarkdown(
		serializeMarkdown([createBlock("table", props)]),
	);
	expect(rest).toEqual([]);
	return block.props as TableProps;
};

describe("merged cells", () => {
	it("take the text of all, in lines, and give one cell", () => {
		const table = grid(3, 3);
		const merged = on(table, mergeCells(table, box(0, 0, 1, 1)));
		expect(textOf(merged.rows[0][0])).toBe("a1\nb1\na2\nb2");
		expect(textOf(merged.rows[1][1])).toBe("");
		const layout = tableLayout(merged);
		expect(layout.span(0, 0)).toEqual({ rows: 2, cols: 2 });
		expect(layout.covered(1, 1)).toBe(true);
		expect(layout.covered(0, 0)).toBe(false);
		expect(layout.at(1, 1)).toEqual([0, 0]);
		expect(texts(table)).toBe("a1 b1 c1/a2 b2 c2/a3 b3 c3");
		// Splitting gives the cells back; the text stays in the first.
		const split = on(merged, splitCells(merged, box(1, 1)));
		expect(split.merges).toBeUndefined();
		expect(textOf(split.rows[0][0])).toBe("a1\nb1\na2\nb2");
	});

	it("a selection takes in every merged cell it touches, one after another", () => {
		const table = grid(4, 4, {
			merges: [
				{ row: 0, col: 1, rows: 1, cols: 2 },
				{ row: 1, col: 2, rows: 2, cols: 1 },
			],
		});
		const { grow } = tableLayout(table);
		expect(grow(box(0, 0, 0, 1))).toEqual(box(0, 0, 0, 2));
		expect(grow(box(0, 1, 1, 1))).toEqual(box(0, 1, 2, 2));
		expect(grow(box(3, 3))).toEqual(box(3, 3));
		const all = on(table, mergeCells(table, box(0, 1, 1, 1)));
		expect(all.merges).toEqual([{ row: 0, col: 1, rows: 3, cols: 2 }]);
	});

	it("grow and move with rows and columns put in", () => {
		const table = grid(3, 3, {
			merges: [{ row: 1, col: 1, rows: 2, cols: 2 }],
			fills: [{ row: 1, col: 1, rows: 2, cols: 2, color: RED }],
		});
		const area = (change: Partial<TableProps>) => {
			const { color: _, ...fill } = change.fills?.[0] ?? { color: "" };
			expect(fill).toEqual(change.merges?.[0]);
			return change.merges?.[0];
		};
		expect(area(insertRow(table, 1))).toMatchObject({ row: 2, rows: 2 });
		expect(area(insertRow(table, 2))).toMatchObject({ row: 1, rows: 3 });
		expect(area(insertRow(table, 3))).toMatchObject({ row: 1, rows: 2 });
		expect(area(insertColumn(table, 0))).toMatchObject({ col: 2, cols: 2 });
		expect(area(insertColumn(table, 2))).toMatchObject({ col: 1, cols: 3 });
		expect(insertColumn(table, 2).rows?.[0]).toHaveLength(4);
	});

	it("shrink when rows and columns go, and keep their text", () => {
		const table = grid(4, 3);
		const merged = on(table, mergeCells(table, box(1, 0, 2, 1)));
		const without = (from: number, to: number) =>
			on(merged, removeRows(merged, from, to));
		expect(without(0, 0).merges).toEqual([
			{ row: 0, col: 0, rows: 2, cols: 2 },
		]);
		expect(without(1, 1).merges).toEqual([
			{ row: 1, col: 0, rows: 1, cols: 2 },
		]);
		expect(textOf(without(1, 1).rows[1][0])).toBe("a2\nb2\na3\nb3");
		expect(without(0, 1).merges).toEqual([
			{ row: 0, col: 0, rows: 1, cols: 2 },
		]);
		expect(without(1, 2).merges).toBeUndefined();
		expect(texts(without(1, 2))).toBe("a1 b1 c1/a4 b4 c4");
		const narrow = on(merged, removeColumns(merged, 0, 0));
		expect(narrow.merges).toEqual([{ row: 1, col: 0, rows: 2, cols: 1 }]);
		expect(textOf(narrow.rows[1][0])).toBe("a2\nb2\na3\nb3");
		expect(narrow.align).toHaveLength(2);
	});
});

describe("backgrounds", () => {
	it("are set, replaced and taken away cell by cell", () => {
		let table = grid(3, 3);
		table = on(table, fillCells(table, box(0, 0, 2, 2), YELLOW));
		expect(table.fills).toEqual([
			{ row: 0, col: 0, rows: 3, cols: 3, color: YELLOW },
		]);
		table = on(table, fillCells(table, box(1, 1), RED));
		const { fill } = tableLayout(table);
		expect([fill(1, 0), fill(1, 1), fill(1, 2)]).toEqual([YELLOW, RED, YELLOW]);
		table = on(table, fillCells(table, box(0, 0, 2, 2), undefined));
		expect(table.fills).toBeUndefined();
	});

	it("a merged cell has the one of its first", () => {
		let table = grid(2, 2);
		table = on(table, fillCells(table, box(0, 0), RED));
		table = on(table, fillCells(table, box(0, 1), YELLOW));
		table = on(table, mergeCells(table, box(0, 0, 0, 1)));
		expect(table.fills).toEqual([
			{ row: 0, col: 0, rows: 1, cols: 2, color: RED },
		]);
	});
});

it("a pasted table brings its look, and splits what it goes over", () => {
	const table = grid(2, 2, { merges: [{ row: 0, col: 1, rows: 2, cols: 1 }] });
	const pasted = grid(2, 2, {
		merges: [{ row: 0, col: 0, rows: 1, cols: 2 }],
		fills: [{ row: 1, col: 1, rows: 1, cols: 1, color: RED }],
	});
	const next = on(table, pasteCells(table, 1, 1, pasted));
	expect(texts(next)).toBe("a1 b1 /a2 a1 b1/ a2 b2");
	expect(next.merges).toEqual([{ row: 1, col: 1, rows: 1, cols: 2 }]);
	expect(next.fills).toEqual([
		{ row: 2, col: 2, rows: 1, cols: 1, color: RED },
	]);
});

describe("Markdown", () => {
	it("a plain table is written as before", () => {
		expect(serializeMarkdown([createBlock("table", grid(2, 2))])).toBe(
			"| a1 | b1 |\n| --- | --- |\n| a2 | b2 |\n",
		);
	});

	it("the look is a comment under the table, and comes back", () => {
		let table = grid(3, 3, {
			headerRow: true,
			sideBorders: false,
			endBorders: false,
		});
		table = on(table, mergeCells(table, box(0, 0, 1, 1)));
		table = on(table, fillCells(table, box(2, 0, 2, 2), YELLOW));
		table = on(table, fillCells(table, box(0, 2), RED));
		expect(writeLook(table)).toBe(
			`<!-- table: header-row; no-end-borders; no-side-borders; merge A1:B2; fill ${RED} C1; fill ${YELLOW} A3:C3 -->`,
		);
		const back = roundTrip(table);
		expect(back).toEqual(JSON.parse(JSON.stringify(table)));
		// With text around it, and nothing left behind.
		const doc = `before\n\n${serializeMarkdown([createBlock("table", table)])}\nafter\n`;
		expect(parseMarkdown(doc).map((b) => b.type)).toEqual([
			"paragraph",
			"table",
			"paragraph",
		]);
		expect(serializeMarkdown(parseMarkdown(doc))).toBe(doc);
	});

	it("columns past Z", () => {
		const table = grid(1, 1);
		table.rows[0] = Array.from({ length: 60 }, () => []);
		table.align = table.rows[0].map(() => null);
		for (const col of [25, 26, 51, 52]) {
			const filled = on(table, fillCells(table, box(0, col), RED));
			expect(roundTrip(filled).fills).toEqual(filled.fills);
		}
	});

	it("what does not fit the table is left out", () => {
		const read = (look: string) =>
			parseMarkdown(
				`| a | b |\n| - | - |\n| c | d |\n<!-- table: ${look} -->`,
			)[0].props as TableProps;
		expect(
			read("merge D9:E9 A1 B1:A1; fill red A1; fill #12345 A1; x"),
		).toEqual({
			rows: read("").rows,
			align: [null, null],
		});
		// Over the edge as far as there are cells; the first of two that overlap.
		expect(read("merge B1:Z99 A1:B1").merges).toEqual([
			{ row: 0, col: 1, rows: 2, cols: 1 },
		]);
	});

	it("props from elsewhere are checked too", () => {
		const props = grid(2, 2, {
			merges: [{ row: 0, col: 0, rows: 1, cols: 1e9 }, null, { row: "x" }],
			fills: [
				{ row: 0, col: 0, rows: 1, cols: 1, color: 'red"><script>' },
				{ row: 0, col: 1, rows: 1, cols: 1, color: RED },
			],
			headerRow: "yes",
		});
		const [block] = parseMarkdown(toFencedJson(createBlock("table", props)));
		expect(block.props).toEqual({
			rows: props.rows,
			align: props.align,
			merges: [{ row: 0, col: 0, rows: 1, cols: 2 }],
			fills: [{ row: 0, col: 1, rows: 1, cols: 1, color: RED }],
		});
		expect(serializeHtml([createBlock("table", props)])).not.toContain(
			"script",
		);
	});
});

describe("HTML", () => {
	const html = (props: TableProps) =>
		serializeHtml([createBlock("table", props)]);
	it("a plain table is written as before", () => {
		expect(html(grid(2, 1))).toBe(
			"<table><thead><tr><th>a1</th></tr></thead><tbody><tr><td>a2</td></tr></tbody></table>",
		);
	});
	it("has spans, backgrounds, and marks for the stylesheet", () => {
		const table = grid(3, 2, {
			align: ["center", null],
			headerColumn: true,
			sideBorders: false,
			merges: [{ row: 1, col: 0, rows: 2, cols: 1 }],
			fills: [{ row: 1, col: 0, rows: 1, cols: 1, color: RED }],
		});
		expect(html(table)).toBe(
			`<table data-open="sides"><thead><tr><th data-shaded style="text-align:center">a1</th><th>b1</th></tr></thead><tbody><tr><td data-shaded rowspan="2" style="text-align:center;background-color:${RED}">a2</td><td>b2</td></tr><tr><td>b3</td></tr></tbody></table>`,
		);
	});
	it("a cell merged over the first row and the next stays whole", () => {
		// A row span ends with its group of rows.
		const table = grid(2, 2, {
			merges: [{ row: 0, col: 0, rows: 2, cols: 1 }],
		});
		expect(html(table)).toBe(
			'<table><tbody><tr><th rowspan="2">a1</th><th>b1</th></tr><tr><td>b2</td></tr></tbody></table>',
		);
	});
});

it("options are written only where they differ", () => {
	expect(toggleTableOption({}, "headerRow")).toEqual({ headerRow: true });
	expect(toggleTableOption({ headerRow: true }, "headerRow")).toEqual({
		headerRow: undefined,
	});
	expect(toggleTableOption({}, "sideBorders")).toEqual({ sideBorders: false });
});
