import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { normalize, setMark, toggleMark, typingMarksAt } from "../model/inline";
import { createBlock, registerSchema } from "../model/schema";
import {
	MarkdownCache,
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
	serializeWithMap,
	withParagraphIndent,
} from ".";
import { random, randomDoc, randomEdit } from "./fixtures";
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

	it("keeps underline as <u>, which Markdown has no syntax for", () => {
		const runs = parseInline("a <u>b **c**</u> d");
		expect(runs).toEqual([
			{ text: "a " },
			{ text: "b ", marks: { underline: true } },
			{ text: "c", marks: { bold: true, underline: true } },
			{ text: " d" },
		]);
		expect(serializeInline(runs)).toBe("a <u>b **c**</u> d");
		expect(roundTrip("x **<u>y</u>** ~~<u>z</u>~~\n")).toBe(
			"x **<u>y</u>** <u>~~z~~</u>\n",
		);
		expect(serializeHtml(parseMarkdown("<u>u</u>"))).toContain("<u>u</u>");
		// A literal "<u>" typed as text stays text.
		expect(serializeInline([{ text: "<u>" }])).toBe("\\<u>");
		expect(parseInline("\\<u>x")).toEqual([{ text: "<u>x" }]);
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

	it("keeps how a code block is shown, and what other tools wrote there", () => {
		const source =
			'```ts showLineNumbers wrap=false title="a b"\nx\n```\n\n```wrap\ny\n```\n';
		const blocks = parseMarkdown(source);
		expect(blocks.map((b) => b.props)).toEqual([
			{
				language: "ts",
				lineNumbers: true,
				wrap: false,
				meta: 'title="a b"',
				code: "x",
			},
			{ language: "", wrap: true, code: "y" },
		]);
		expect(serializeMarkdown(blocks)).toBe(source);
		expect(serializeHtml(blocks)).toContain(
			'<pre data-wrap="false" data-line-numbers="true"><code class="language-ts">',
		);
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

	it("keeps to-dos and bullets in lists of their own", () => {
		const tags = (source: string) =>
			serializeHtml(parseMarkdown(source))
				.replace(/<input[^>]*>|\n/g, "")
				.replace(/ class="task-list"/g, "!");
		expect(tags("- [ ] a\n- b\n- [x] c\n")).toBe(
			"<ul!><li> a</li></ul><ul><li>b</li></ul><ul!><li> c</li></ul>",
		);
		expect(tags("- a\n  - [ ] b\n  - c\n- d\n")).toBe(
			"<ul><li>a<ul!><li> b</li></ul><ul><li>c</li></ul></li><li>d</li></ul>",
		);
	});

	it("goes on with nested lists after what lies over the text", () => {
		const html = (at: number, source: string) => {
			const blocks = parseMarkdown(source);
			const over = createBlock("sticker", { src: "/a.png", place: "free" });
			blocks.splice(at, 0, over, { ...over, id: "other" });
			return serializeHtml(blocks)
				.replace(/<div.*?<\/div>/gs, "~")
				.replace(/<input[^>]*>|\n/g, "")
				.replace(/ class="task-list"/g, "!")
				.replace(/<li class="goes-on"[^>]*>/g, "<on>");
		};
		expect(html(2, "- [ ] a\n  - [x] b\n  - [ ] c\n- [ ] d\n")).toBe(
			"<ul!><li> a<ul!><li> b</li></ul></li></ul>~~<ul!><on><ul!><li> c</li></ul></li><li> d</li></ul>",
		);
		// The holder has the number of the last item, and the next goes on from it.
		expect(html(3, "1. a\n2. b\n    1. c\n    2. d\n3. e\n")).toBe(
			'<ol><li>a</li><li>b<ol><li>c</li></ol></li></ol>~~<ol start="2"><on><ol start="2"><li>d</li></ol></li><li>e</li></ol>',
		);
		// Right under its parent, and at the end of what is inside.
		expect(html(1, "- a\n  - b\n- c\n")).toBe(
			"<ul><li>a</li></ul>~~<ul><on><ul><li>b</li></ul></li><li>c</li></ul>",
		);
		expect(html(2, "- a\n  - b\n- c\n")).toBe(
			"<ul><li>a<ul><li>b</li></ul></li></ul>~~<ul><li>c</li></ul>",
		);
		expect(html(2, "- a\n  - b\n\ntext\n\n- c\n")).toBe(
			"<ul><li>a<ul><li>b</li></ul></li></ul>~~<p>text</p><ul><li>c</li></ul>",
		);
	});
});

describe("styles", () => {
	it("a to-do's box goes by the size its text starts with", () => {
		const html = (source: string) => serializeHtml(parseMarkdown(source));
		expect(
			html('- [x] <span style="font-size: 28px">big</span> rest'),
		).toContain('checked style="font-size: 28px">');
		expect(
			html('- [ ] rest <span style="font-size: 28px">big</span>'),
		).toContain('<input type="checkbox" disabled> rest');
	});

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

describe("incremental serializer", () => {
	const lineCount = (markdown: string) => markdown.split("\n").length - 1;

	it("matches serializeWithMap on random documents and edits", () => {
		for (let seed = 1; seed <= 25; seed++) {
			const r = random(seed);
			const cache = new MarkdownCache();
			let blocks = randomDoc(r, 30);
			for (let step = 0; step < 60; step++) {
				const expected = serializeWithMap(blocks);
				expect(cache.serialize(blocks)).toEqual(expected);
				expect(cache.layout(blocks).lines).toBe(lineCount(expected.markdown));
				blocks = randomEdit(r, blocks);
			}
		}
	});

	it("counts lines incrementally without laying the document out", () => {
		for (let seed = 1; seed <= 25; seed++) {
			const r = random(seed + 100);
			const cache = new MarkdownCache();
			let blocks = randomDoc(r, 1 + (seed % 4) * 10);
			for (let step = 0; step < 80; step++) {
				// Skip some counts so one count spans several edits.
				if (r() < 0.6)
					expect(cache.lineCount(blocks)).toBe(
						lineCount(serializeWithMap(blocks).markdown),
					);
				blocks = randomEdit(r, blocks);
			}
		}
	});

	it("counts the lines of a changed list item and its neighbours", () => {
		const cache = new MarkdownCache();
		const blocks = parseMarkdown("- a\n- b\n\npara\n");
		expect(cache.lineCount(blocks)).toBe(4);
		// "b" becomes a paragraph: the separator before "para" stays loose, the
		// one before "b" turns loose too.
		const next = [blocks[0], { ...blocks[1], type: "paragraph" }, blocks[2]];
		expect(cache.lineCount(next)).toBe(
			lineCount(serializeWithMap(next).markdown),
		);
		const multi = [
			{ ...blocks[0], content: [{ text: "x\ny" }] },
			...next.slice(1),
		];
		expect(cache.lineCount(multi)).toBe(
			lineCount(serializeWithMap(multi).markdown),
		);
	});

	it("counts the lines of empty documents like the joined text", () => {
		const cache = new MarkdownCache();
		for (const blocks of [
			[],
			[createBlock("paragraph")],
			[createBlock("paragraph"), createBlock("paragraph")],
		]) {
			const { markdown } = serializeWithMap(blocks);
			expect(cache.layout(blocks).lines).toBe(lineCount(markdown));
			expect(cache.lineCount(blocks)).toBe(lineCount(markdown));
		}
	});

	it("serializes only the blocks that changed", () => {
		let calls = 0;
		registerSchema({
			type: "counted",
			content: true,
			defaults: () => ({}),
			toMarkdown: (b, ctx) => {
				calls++;
				return ctx.inline(b.content);
			},
			toHtml: () => "",
		});
		const blocks = Array.from({ length: 50 }, (_, i) =>
			createBlock("counted", {}, [{ text: `b${i}` }]),
		);
		const cache = new MarkdownCache();
		cache.serialize(blocks);
		expect(calls).toBe(50);
		const next = [...blocks];
		next[10] = { ...next[10], content: [{ text: "changed" }] };
		calls = 0;
		const out = cache.serialize(next);
		expect(calls).toBe(1);
		expect(out).toEqual(serializeWithMap(next));
		// Counting lines reuses the same cache.
		calls = 0;
		const other = [...next];
		other[20] = { ...other[20], content: [{ text: "x" }] };
		cache.lineCount(next);
		cache.lineCount(other);
		expect(calls).toBe(1);
	});

	it("renumbers and re-indents cached list items", () => {
		const cache = new MarkdownCache();
		const items = parseMarkdown("9. a\n10. b\n    - c\n");
		expect(cache.serialize(items).markdown).toBe("9. a\n10. b\n    - c\n");
		// Without "a" the list restarts at 1 and "c" hangs under a shorter marker.
		expect(cache.serialize(items.slice(1)).markdown).toBe("1. b\n   - c\n");
		const top = createBlock("numbered", {}, [{ text: "z" }]);
		expect(cache.serialize([top, ...items.slice(1)]).markdown).toBe(
			"1. z\n2. b\n   - c\n",
		);
	});

	it("drops cached text when a block type is registered again", () => {
		const schema = (out: string) => ({
			type: "versioned",
			content: false,
			defaults: () => ({}),
			toMarkdown: () => out,
			toHtml: () => "",
		});
		registerSchema(schema("v1"));
		const blocks = [createBlock("versioned")];
		const cache = new MarkdownCache();
		expect(cache.serialize(blocks).markdown).toBe("v1\n");
		registerSchema(schema("v2"));
		expect(cache.serialize(blocks).markdown).toBe("v2\n");
		// A changed block is counted with the schema registered now.
		const lines = new MarkdownCache();
		const doc = [createBlock("paragraph"), createBlock("versioned")];
		expect(lines.lineCount(doc)).toBe(3);
		registerSchema(schema("v3\nsecond line"));
		const edited = [doc[0], createBlock("versioned")];
		expect(lines.lineCount(edited)).toBe(4);
	});
});

describe("text indent", () => {
	it("moves in the first line of a paragraph, and all of anything else", () => {
		const html = (markdown: string, indent?: "first" | "all") =>
			serializeHtml(withParagraphIndent(parseMarkdown(markdown), indent));
		const text = "para <!-- indent: 2 -->";
		expect(html(text)).toBe('<p style="text-indent: 4em">para</p>');
		expect(html(text, "all")).toBe('<p style="margin-left: 4em">para</p>');
		expect(html("## Head <!-- indent: 1 -->")).toContain("margin-left: 2em");
		// There is no first line in the middle.
		expect(html("para <!-- indent: 1; align: center -->")).toContain(
			"margin-left: 2em",
		);
	});
	it("gives views the same block each time, and Markdown none of it", () => {
		const blocks = parseMarkdown("one\n\ntwo <!-- indent: 1 -->\n");
		const all = withParagraphIndent(blocks, "all");
		expect(all[0]).toBe(blocks[0]);
		expect(withParagraphIndent(blocks, "all")[1]).toBe(all[1]);
		expect(serializeMarkdown(all)).toBe(serializeMarkdown(blocks));
	});
	it("round-trips paragraph indentation in the style comment", () => {
		const md =
			"para <!-- indent: 2 -->\n\n## Head <!-- indent: 1; align: center -->\n";
		const blocks = parseMarkdown(md);
		expect(blocks[0].props.indent).toBe(2);
		expect(blocks[1].props).toMatchObject({ indent: 1, align: "center" });
		expect(serializeMarkdown(blocks)).toBe(md);
	});
});
