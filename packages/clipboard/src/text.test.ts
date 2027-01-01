import { describe, expect, it } from "vitest";
import {
	createBlock,
	parseMarkdown,
	serializeMarkdown,
} from "../../folio/src/core";
import { blocksToRuns } from "../../folio/src/dom/blockText";
import { looksLikeMarkdown } from "../../folio/src/dom/pasteText";
import type { PasteTools } from "./editor";
import { textToBlocks as read } from "./text";

const tools = {
	createBlock,
	parseMarkdown,
	isMarkdown: looksLikeMarkdown,
	toRuns: blocksToRuns,
	marksOf: () => ({}),
} as unknown as PasteTools;
const textToBlocks = (text: string) => read(text, tools);

const md = (text: string) => serializeMarkdown(textToBlocks(text)).trimEnd();

describe("plain text to blocks", () => {
	it("makes every line a paragraph when there is no Markdown", () => {
		expect(md("标题\n第一段\n\n第二段\n")).toBe("标题\n\n第一段\n\n第二段");
	});

	it("reads the line separators of iOS and Windows", () => {
		expect(md("一\u2028二\u2029三\r\n四")).toBe("一\n\n二\n\n三\n\n四");
	});

	it("turns bullet characters into nested lists", () => {
		expect(md("要点\n• 甲\n  ◦ 甲一\n• 乙\n结尾")).toBe(
			"要点\n\n- 甲\n  - 甲一\n- 乙\n\n结尾",
		);
		expect(md("•\t甲\n◦\t甲一\n▪\t甲一一\n•\t乙")).toBe(
			"- 甲\n  - 甲一\n    - 甲一一\n- 乙",
		);
	});

	it("keeps list numbers around other lines", () => {
		expect(md("1. 甲\n说明\n2. 乙")).toBe("1. 甲\n\n说明\n\n2. 乙");
	});

	it("reads Markdown, with bullet characters outside code", () => {
		expect(md("## 标题\n• **甲**\n\n```\n• x\n# y\n```")).toBe(
			"## 标题\n\n- **甲**\n\n```\n• x\n# y\n```",
		);
	});

	it("reads one line of Markdown", () => {
		expect(textToBlocks("这是**重点**和`code`")[0].content).toEqual([
			{ text: "这是" },
			{ text: "重点", marks: { bold: true } },
			{ text: "和" },
			{ text: "code", marks: { code: true } },
		]);
	});

	it("leaves text that only resembles Markdown", () => {
		for (const text of ["2 * 3 * 4", "a ** b", "snake_case_name", "#标签"])
			expect(textToBlocks(text)[0].content).toEqual([{ text }]);
	});

	it("turns tab-separated lines into a table", () => {
		expect(md("a\tb\n1\t")).toBe("| a | b |\n| --- | --- |\n| 1 |   |");
		expect(md("a\tb\n1")).not.toContain("|");
	});

	const table =
		"| 名称 | 价格 | 说明 |\n| --- | --- | --- |\n| 甲 | 1 | 好 |\n| 乙 | 2 | 坏 |";

	it("finds tab-separated tables between other lines", () => {
		// What Safari copies as text.
		expect(
			md(
				"前面\n\n名称\t价格\t说明\n甲\t1\t好\n乙\t2\t坏\n• 列表\n1. 一\nx\ty\n1\t2\n后面",
			),
		).toBe(
			`前面\n\n${table}\n\n- 列表\n\n1. 一\n\n| x | y |\n| --- | --- |\n| 1 | 2 |\n\n后面`,
		);
		// In Markdown too, but not in its code.
		expect(
			md(
				"**前面**\n名称\t价格\t说明\n甲\t1\t好\n乙\t2\t坏\n后面\n```\na\tb\n1\t2\n```",
			),
		).toBe(`**前面**\n\n${table}\n\n后面\n\n\`\`\`\na\tb\n1\t2\n\`\`\``);
	});

	it("fills up rows that are only partly selected", () => {
		expect(md("说明\t三\n甲\t1\t好\n乙\t2\t坏\n丙\t3")).toBe(
			"|   | 说明 | 三 |\n| --- | --- | --- |\n| 甲 | 1 | 好 |\n| 乙 | 2 | 坏 |\n| 丙 | 3 |   |",
		);
	});

	it("keeps line breaks and empty cells in a tab-separated table", () => {
		expect(md("名\t一\t二\n甲\t1\t好\n很好\n乙\t2\n3\t\n丙\t4\t5")).toBe(
			"| 名 | 一 | 二 |\n| --- | --- | --- |\n| 甲 | 1 | 好<br>很好 |\n| 乙 | 2<br>3 |   |\n| 丙 | 4 | 5 |",
		);
		expect(md("\t甲\t乙\n价格\t1\t2")).toBe(
			"|   | 甲 | 乙 |\n| --- | --- | --- |\n| 价格 | 1 | 2 |",
		);
		expect(md("序号\t名称\n1.\t甲")).not.toContain("|");
		expect(md("步骤\t说明\n1. 装\t甲\n2. 用\t乙")).toContain("| 1. 装 | 甲 |");
	});

	it("leaves other text with tabs", () => {
		for (const text of [
			"姓名:\t张三\n电话:\t\t123",
			"\tif a:\tb\n\t\treturn",
			"一\t二",
		])
			expect(textToBlocks(text).every((b) => b.type === "paragraph")).toBe(
				true,
			);
	});

	it("completes Markdown tables that are only partly selected", () => {
		const rest = "| 甲 | 1 | 好 |\n| 乙 | 2 | 坏 |";
		const without = "| 甲 | 1 | 好 |\n| --- | --- | --- |\n| 乙 | 2 | 坏 |";
		expect(md(`价格 | 说明 |\n| --- | --- | --- |\n${rest}`)).toBe(
			table.replace("名称", " "),
		);
		expect(md(`--- | --- |\n${rest}`)).toBe(without);
		expect(md(`前面\n\n${rest}\n\n后面`)).toBe(`前面\n\n${without}\n\n后面`);
		expect(md("| 甲 | 1 | 好 |\n| 乙 | 2")).toContain("| 乙 | 2 |   |");
		expect(md(table.replace(/\n/g, "\n\n"))).toBe(table);
		expect(md(table.replace("| --- |", "| :---: |"))).toContain(":---:");
	});

	it("does not take other lines with pipes for a table", () => {
		for (const text of ["|a| + |b|\n|c| + |d|", "| a |\n| b |", "a | b\nc | d"])
			expect(textToBlocks(text).some((b) => b.type === "table")).toBe(false);
	});
});
