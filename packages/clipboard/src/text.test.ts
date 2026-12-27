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
});
