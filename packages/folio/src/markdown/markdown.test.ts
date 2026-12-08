import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { normalize, setMark, toggleMark, typingMarksAt } from "../model/inline";
import {
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
	serializeWithMap,
} from ".";
import { parseInline, serializeInline } from "./inline";

const roundTrip = (md: string) => serializeMarkdown(parseMarkdown(md));

describe("inline markdown", () => {
	it("parses common marks", () => {
		expect(parseInline("a **b** *c* ~~d~~ `e` [f](http://x.y)")).toEqual([
			{ text: "a " },
			{ text: "b", marks: { bold: true } },
			{ text: " " },
			{ text: "c", marks: { italic: true } },
			{ text: " " },
			{ text: "d", marks: { strike: true } },
			{ text: " " },
			{ text: "e", marks: { code: true } },
			{ text: " " },
			{ text: "f", marks: { link: "http://x.y" } },
		]);
	});

	it("handles nested and adjacent marks", () => {
		const runs = parseInline("***both*** and **bold *italic***");
		expect(runs[0]).toEqual({
			text: "both",
			marks: { bold: true, italic: true },
		});
		expect(serializeInline(runs)).toBe("***both*** and **bold *italic***");
	});

	it("keeps intraword underscores literal", () => {
		expect(parseInline("snake_case_name")).toEqual([
			{ text: "snake_case_name" },
		]);
		expect(serializeInline([{ text: "snake_case_name" }])).toBe(
			"snake_case_name",
		);
	});

	it("escapes syntax characters in plain text", () => {
		const runs = [{ text: "2 * 3 = `6` [x]" }];
		expect(parseInline(serializeInline(runs))).toEqual(runs);
	});

	it("moves whitespace outside of delimiters", () => {
		const runs = normalize([
			{ text: "a " },
			{ text: "b ", marks: { bold: true } },
			{ text: "c" },
		]);
		expect(serializeInline(runs)).toBe("a **b** c");
	});

	it("round-trips links that contain marks", () => {
		const md = "see [the **docs**](https://a.b/c) now";
		expect(serializeInline(parseInline(md))).toBe(md);
	});
});

describe("inline operations", () => {
	it("toggles marks over ranges", () => {
		const runs = [{ text: "hello world" }];
		const bold = toggleMark(runs, 0, 5, "bold");
		expect(bold).toEqual([
			{ text: "hello", marks: { bold: true } },
			{ text: " world" },
		]);
		expect(toggleMark(bold, 0, 5, "bold")).toEqual(runs);
	});

	it("does not extend code or links while typing", () => {
		const runs = setMark([{ text: "ab" }], 0, 2, "code", true);
		expect(typingMarksAt(runs, 2)).toBeUndefined();
		const bold = setMark([{ text: "ab" }], 0, 2, "bold", true);
		expect(typingMarksAt(bold, 2)).toEqual({ bold: true });
	});
});

describe("block markdown", () => {
	it("parses headings, paragraphs, quotes and dividers", () => {
		const blocks = parseMarkdown(
			"# Title\n\nSome *text*\nnext line\n\n> quoted\n\n---\n",
		);
		expect(blocks.map((b) => b.type)).toEqual([
			"heading",
			"paragraph",
			"quote",
			"divider",
		]);
		expect(blocks[1].content?.map((r) => r.text).join("")).toBe(
			"Some text\nnext line",
		);
	});

	it("parses nested and task lists", () => {
		const blocks = parseMarkdown(
			"- a\n  - b\n    1. c\n- [x] done\n- [ ] todo\n",
		);
		expect(blocks.map((b) => [b.type, b.props.indent])).toEqual([
			["bulleted", 0],
			["bulleted", 1],
			["numbered", 2],
			["todo", 0],
			["todo", 0],
		]);
		expect(blocks[3].props.checked).toBe(true);
	});

	it("parses fenced code without touching its content", () => {
		const blocks = parseMarkdown(
			"```ts\nconst a = **1**;\n\n# not a heading\n```\n",
		);
		expect(blocks).toHaveLength(1);
		expect(blocks[0].props).toEqual({
			language: "ts",
			code: "const a = **1**;\n\n# not a heading",
		});
	});

	it("parses GFM tables and alerts", () => {
		const blocks = parseMarkdown(
			"| a | b |\n| :-- | --: |\n| 1 | **2** |\n\n> [!TIP]\n> be nice\n",
		);
		expect(blocks[0].type).toBe("table");
		expect(blocks[0].props.align).toEqual(["left", "right"]);
		expect(blocks[1].type).toBe("callout");
		expect(blocks[1].props.variant).toBe("tip");
	});

	const samples = [
		"# Title\n\nParagraph with **bold**, *italic*, ~~strike~~ and `code`.\n",
		"- one\n- two\n  - nested\n    - deeper\n- three\n",
		"1. first\n2. second\n   1. inner\n3. third\n",
		"- [ ] open\n- [x] closed\n",
		"> a quote\n> on two lines\n",
		"> [!WARNING]\n> careful\n",
		"```js\nconsole.log(1)\n```\n",
		"---\n",
		"![alt text](https://example.com/a.png)\n",
		"| h1 | h2 |\n| --- | :---: |\n| a | b \\| c |\n",
		"Line one\nline two\n",
		"\\# not heading\n\n\\- not list\n\n1\\. not ordered\n",
		"3. starts at three\n4. four\n",
	];
	for (const md of samples) {
		it(`round-trips ${JSON.stringify(md.slice(0, 24))}`, () => {
			expect(roundTrip(md)).toBe(md);
		});
	}

	it("keeps unknown block types losslessly", () => {
		const md =
			'```block:kanban\n{\n  "props": {\n    "columns": 3\n  }\n}\n```\n';
		const blocks = parseMarkdown(md);
		expect(blocks[0].type).toBe("kanban");
		expect(serializeMarkdown(blocks)).toBe(md);
	});

	it("maps blocks to source lines", () => {
		const blocks = parseMarkdown("# A\n\n- x\n- y\n\npara\nmore\n");
		const { ranges } = serializeWithMap(blocks);
		expect(ranges.map((r) => [r.from, r.to])).toEqual([
			[0, 0],
			[2, 2],
			[3, 3],
			[5, 6],
		]);
	});

	it("renders nested lists to HTML", () => {
		const html = serializeHtml(parseMarkdown("- a\n  - b\n- c\n"));
		expect(html.replace(/\n/g, "")).toBe(
			"<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>",
		);
	});
});

describe("styles", () => {
	it("round-trips colored, highlighted and sized text as <span style>", () => {
		const md =
			'a <span style="color: #e03e2d; background-color: #fff3b0">red **bold**</span> <span style="font-size: 20px">big</span>\n';
		const [p] = parseMarkdown(md);
		expect(p.content).toEqual([
			{ text: "a " },
			{ text: "red ", marks: { color: "#e03e2d", bg: "#fff3b0" } },
			{ text: "bold", marks: { color: "#e03e2d", bg: "#fff3b0", bold: true } },
			{ text: " " },
			{ text: "big", marks: { size: "20px" } },
		]);
		expect(serializeMarkdown([p])).toBe(md);
	});

	it("keeps literal span-like text escaped", () => {
		const md = serializeMarkdown(
			parseMarkdown('\\<span style="color: red">x\\</span>\n'),
		);
		expect(parseMarkdown(md)[0].content).toEqual([
			{ text: '<span style="color: red">x</span>' },
		]);
	});

	it("round-trips block alignment and line height in a trailing comment", () => {
		const md =
			"# Title <!-- align: center -->\n\nbody <!-- align: right; line-height: 2 -->\n\n- item <!-- line-height: 1.5 -->\n";
		const blocks = parseMarkdown(md);
		expect(blocks[0].props).toMatchObject({ level: 1, align: "center" });
		expect(blocks[1].props).toMatchObject({ align: "right", lineHeight: 2 });
		expect(blocks[2].props).toMatchObject({ lineHeight: 1.5 });
		expect(blocks[1].content).toEqual([{ text: "body" }]);
		expect(serializeMarkdown(blocks)).toBe(md);
		expect(serializeHtml(blocks)).toContain(
			'<p style="text-align: right; line-height: 2">body</p>',
		);
	});

	it("leaves style comments inside code fences and escaped ones alone", () => {
		const md =
			"```\nx <!-- align: center -->\n```\n\n\\<!-- align: center -->\n";
		const blocks = parseMarkdown(md);
		expect(blocks[0].props.align).toBeUndefined();
		expect(blocks[1].props.align).toBeUndefined();
	});
});

describe("text indent", () => {
	it("round-trips paragraph indentation in the style comment", () => {
		const md =
			"para <!-- indent: 2 -->\n\n## Head <!-- indent: 1; align: center -->\n";
		const blocks = parseMarkdown(md);
		expect(blocks[0].props.indent).toBe(2);
		expect(blocks[1].props).toMatchObject({ indent: 1, align: "center" });
		expect(serializeMarkdown(blocks)).toBe(md);
	});
});
