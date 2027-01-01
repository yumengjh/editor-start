import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, serializeMarkdown } from "../markdown";
import { renderToHtml } from "../render/html";
import { chosenProps } from "../store/commands";
import { defaultSettings, EditorStore } from "../store/store";
import { fromText, runsToHtml, setMark } from "./inline";
import {
	bordersOf,
	TABLE_BORDERS,
	type TableProps,
	withBorders,
} from "./table";

describe("the weight of text", () => {
	it("is kept in Markdown, and only as a number", () => {
		const line = '<span style="font-weight: 300">轻</span>重\n';
		expect(serializeMarkdown(parseMarkdown(line))).toBe(line);
		const odd = '<span style="font-weight: bolder">轻</span>重\n';
		expect(parseMarkdown(odd)[0].content).toEqual([{ text: "轻重" }]);
	});

	it("and bold: the later one holds", () => {
		const light = setMark(
			fromText("字", { bold: true }),
			0,
			1,
			"weight",
			"300",
		);
		expect(light).toEqual([{ text: "字", marks: { weight: "300" } }]);
		expect(setMark(light, 0, 1, "bold", true)).toEqual([
			{ text: "字", marks: { bold: true } },
		]);
		expect(setMark(light, 0, 1, "weight", undefined)).toEqual([{ text: "字" }]);
	});

	it("of a document from elsewhere writes no other style", () => {
		const html = runsToHtml([
			{ text: "a", marks: { weight: "300;color:red" } },
		]);
		expect(html).toBe("a");
	});

	it("of headings is said by the root, for what is not the usual", () => {
		const shell = (headingWeight?: number) =>
			renderToHtml({ markdown: "# A" }, { shell: true, headingWeight }).html;
		expect(shell(400)).toContain('data-heading-weight="400"');
		for (const weight of [undefined, 700, 650])
			expect(shell(weight)).not.toContain("data-heading-weight");
	});
});

describe("the borders of a table", () => {
	const table = (props = {}) =>
		({ rows: [[[]]], align: [null], ...props }) as TableProps;

	it("are one of four, or a mix", () => {
		for (const borders of TABLE_BORDERS)
			expect(bordersOf(table(withBorders(borders)))).toBe(borders);
		expect(bordersOf(table({ endBorders: false }))).toBeUndefined();
	});

	it("stand in the line beneath it, and in the HTML", () => {
		const text =
			"| a | b |\n| --- | --- |\n| 1 | 2 |\n<!-- table: no-end-borders; no-side-borders; no-inner-borders -->\n";
		const blocks = parseMarkdown(text);
		expect(bordersOf(blocks[0].props as TableProps)).toBe("none");
		expect(serializeMarkdown(blocks)).toBe(text);
		expect(renderToHtml({ blocks }).html).toContain(
			'<table data-open="ends sides inner">',
		);
	});

	it("of a new one are those of the settings; nothing else gets any", () => {
		const store = new EditorStore([], {
			...defaultSettings,
			tableBorders: "outer",
		});
		const props = chosenProps(store, "table") as TableProps;
		expect(bordersOf(props)).toBe("outer");
		expect(props.rows).toHaveLength(3);
		expect("endBorders" in props).toBe(false);
		expect(chosenProps(store, "code", { code: "x" })).toEqual({ code: "x" });
	});
});
