import { describe, expect, it } from "vitest";
import {
	parseMarkdown,
	serializeHtml,
	serializeMarkdown,
} from "../../folio/src/core";
import type { FolioPlugin } from "../../folio/src/plugin";
import { installPlugin } from "../../folio/src/plugin";
import { documentPlugin } from "./plugin";
import { createProjector } from "./project";
import {
	chinese,
	createResolver,
	referenceTo,
	tidyReferences,
	type Words,
} from "./resolve";
import { pageOf } from "./setup";
import { adjusted, inlineStyle, sizeName, styleSheet } from "./styles";
import type { DocBlock, StyleRule } from "./types";

installPlugin(documentPlugin() as unknown as FolioPlugin);

const words: Words = {
	section: (n) => `第 ${n} 节`,
	appendix: (n) => `附录 ${n}`,
	caption: (kind, n) =>
		`${{ figure: "图", table: "表", code: "代码" }[kind]} ${n}`,
};
const read = (markdown: string) => parseMarkdown(markdown) as DocBlock[];
const write = (blocks: DocBlock[]) => serializeMarkdown(blocks as never);
const text = (block: DocBlock) => block.content?.map((r) => r.text).join("");
/** The same after reading and writing, once and twice. */
const stays = (markdown: string) => {
	const once = write(read(markdown));
	expect(once).toBe(markdown);
	expect(write(read(once))).toBe(markdown);
};

describe("Markdown", () => {
	it("keeps names, styles and numbers at the end of the line", () => {
		const [heading, paragraph, thanks, data] = read(
			"# Design {#sec:design}\n\nIn short. {.abstract}\n\n# Thanks {-}\n\n# Data {#sec:data .appendix}\n",
		);
		expect(heading.props).toMatchObject({ level: 1, label: "sec:design" });
		expect(text(heading)).toBe("Design");
		expect(paragraph.props.style).toBe("abstract");
		expect(thanks.props.number).toBe(false);
		expect(data.props).toMatchObject({ label: "sec:data", number: "appendix" });
		stays(
			"# Design {#sec:design}\n\nIn short. {.abstract}\n\n# Thanks {-}\n\n# Data {#sec:data .appendix}\n",
		);
	});
	it("keeps text that only looks like it", () => {
		const blocks: DocBlock[] = [
			{
				id: "a",
				type: "paragraph",
				props: {},
				content: [{ text: "x {#abc}" }],
			},
			{ id: "b", type: "paragraph", props: {}, content: [{ text: "x {}" }] },
			{ id: "c", type: "paragraph", props: {}, content: [{ text: "{a: 1}" }] },
			{ id: "d", type: "paragraph", props: {}, content: [{ text: "[TOC]" }] },
			{
				id: "e",
				type: "paragraph",
				props: {},
				content: [{ text: "Table: x {#abc}" }],
			},
		];
		const back = read(write(blocks));
		expect(back.map((block) => block.type)).toEqual(
			blocks.map((block) => block.type),
		);
		expect(back.map(text)).toEqual(blocks.map(text));
		stays("A set {a, b}\n");
	});
	it("has a style on a paragraph without text", () => {
		const block = {
			id: "a",
			type: "paragraph",
			props: { style: "abstract" },
			content: [],
		};
		const [back] = read(write([block]));
		expect(back.props.style).toBe("abstract");
		expect(text(back)).toBe("");
	});
	it("reads captions only with a name behind them", () => {
		const [caption, sentence] = read(
			"Figure: The **system** {#fig:arch}\n\nTable: see below\n",
		);
		expect(caption).toMatchObject({
			type: "caption",
			props: { kind: "figure", label: "fig:arch" },
		});
		expect(text(caption)).toBe("The system");
		expect(sentence.type).toBe("paragraph");
		stays("Figure: The **system** {#fig:arch}\n\nTable: see below\n");
	});
	it("keeps references, contents and page breaks", () => {
		stays(
			"See [@](#@fig:arch), then.\n\n[TOC]\n\n[TOC]{depth=2}\n\n<!-- pagebreak -->\n",
		);
		expect(read("See [@](#@fig:arch)")[0].content?.[1]).toMatchObject({
			text: "@",
			marks: { link: "#@fig:arch" },
		});
	});
	it("keeps settings, and lines it does not know, as front matter", () => {
		const source = `---
title: 校园导览系统
authors: ["张三","李四"]
date: 2026-12-26
numbering: {"headings":true}
styles: {"body":{"firstLine":2}}
tags:
  - a
layout: post
---

# One
`;
		const [settings, heading] = read(source);
		expect(settings.type).toBe("document");
		expect(settings.props).toMatchObject({
			info: { title: "校园导览系统", authors: ["张三", "李四"] },
			numbering: { headings: true },
			styles: { body: { firstLine: 2 } },
			rest: ["tags:", "  - a", "layout: post"],
		});
		expect(heading.type).toBe("heading");
		stays(source);
	});
	it("does not take dividers for front matter", () => {
		expect(read("---\n\ntitle: x\n\n---\n").map((b) => b.type)).toEqual([
			"divider",
			"paragraph",
			"divider",
		]);
		const later = read("Hello\n\n---\ntitle: x\n---\n");
		expect(later.some((b) => b.type === "document")).toBe(false);
		const quoted = read("> ---\n> title: x\n> ---\n");
		expect(quoted.some((b) => b.type === "document")).toBe(false);
	});
	it("puts titles in quotes where they would mean something else", () => {
		for (const title of ["a: b", "2026", "true", " x", "#1", '"q"', "a #b"]) {
			const blocks = [
				{ id: "a", type: "document", props: { info: { title } } },
			];
			expect(read(write(blocks))[0].props.info.title).toBe(title);
		}
	});
});

describe("Markdown, 1000 documents at random", () => {
	it("is the same after writing and reading", () => {
		let seed = 7;
		const next = (n: number) => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return Math.floor((seed / 2147483648) * n);
		};
		const pick = <T>(all: readonly T[]) => all[next(all.length)];
		const words = [
			"text",
			"{#abc}",
			"{-}",
			"{.appendix}",
			"{}",
			"{a}",
			"[TOC]",
			"---",
			"title: x",
			"Figure: x {#fig:a}",
			"Table:",
			"@",
			"#@a",
			"<!-- pagebreak -->",
			"中文",
			"\\",
			"}",
		];
		const content = () =>
			Array.from({ length: 1 + next(3) }, () => pick(words))
				.join(" ")
				.split("|")
				.map((text) => ({ text }));
		const named = () => ({
			...(next(2) ? { label: `l${next(9)}` } : {}),
		});
		const makers: (() => Omit<DocBlock, "id">)[] = [
			() => ({
				type: "paragraph",
				props: { ...named(), ...(next(2) ? { style: "abstract" } : {}) },
				content: content(),
			}),
			() => ({
				type: "heading",
				props: {
					level: 1 + next(3),
					...named(),
					...pick([{}, { number: false }, { number: "appendix" }]),
				},
				content: content(),
			}),
			() => ({
				type: "caption",
				props: {
					kind: pick(["figure", "table", "code"]),
					label: `c${next(9)}`,
				},
				content: content(),
			}),
			() => ({ type: "toc", props: pick([{}, { depth: 2 }]) }),
			() => ({ type: "pagebreak", props: {} }),
			() => ({ type: "divider", props: {} }),
		];
		const shape = (blocks: DocBlock[]) =>
			blocks.map((block) => ({
				type: block.type,
				props: JSON.parse(JSON.stringify(block.props)),
				text: text(block),
			}));
		for (let i = 0; i < 1000; i++) {
			const blocks: DocBlock[] = Array.from(
				{ length: 1 + next(6) },
				(_, n) => ({
					id: `r${n}`,
					...pick(makers)(),
				}),
			);
			if (next(2))
				blocks.unshift({
					id: "d",
					type: "document",
					props: {
						info: { title: content()[0].text },
						numbering: { headings: true },
					},
				});
			const markdown = write(blocks);
			const back = read(markdown);
			expect(shape(back), markdown).toEqual(shape(blocks));
			expect(write(back)).toBe(markdown);
		}
	});
});

describe("numbers", () => {
	const source = `# Start {#sec:start}

## Aim

See [@](#@fig:a), [@](#@tab:a), [@](#@sec:start) and [@](#@gone).

# Design

Figure: One {#fig:a}

Table: Two {#tab:a}

Figure: Three {#fig:b}

# Thanks {-}

# Data {#sec:data .appendix}

## More

Figure: Four {#fig:c}

# Again
`;
	const blocks = read(source);
	const { numbers, byLabel, problems, targets } = createResolver()(
		blocks,
		{ headings: true },
		words,
	);

	it("counts headings, and captions within their chapter", () => {
		expect([...numbers.values()]).toEqual([
			"1",
			"1.1",
			"2",
			"图 2-1",
			"表 2-1",
			"图 2-2",
			"A",
			"A.1",
			"图 A-1",
			"B",
		]);
	});
	it("says what a reference points to, and which points nowhere", () => {
		expect(byLabel.get("fig:a")?.text).toBe("图 2-1");
		expect(byLabel.get("sec:start")?.text).toBe("第 1 节");
		expect(byLabel.get("sec:data")?.text).toBe("附录 A");
		expect(problems).toEqual([
			expect.objectContaining({ kind: "missing", label: "gone" }),
		]);
		expect(targets).toHaveLength(11);
	});
	it("counts captions through where headings have no numbers", () => {
		const plain = createResolver()(blocks, {}, words);
		expect([...plain.numbers.values()]).toEqual([
			"图 1",
			"表 1",
			"图 2",
			"图 3",
		]);
		expect(plain.byLabel.get("sec:start")?.text).toBe("Start");
	});
	it("can leave the first level to the title", () => {
		const { numbers: own } = createResolver()(
			read("# Title\n\n## One\n\n### Two\n\n## Three\n"),
			{ headings: true, from: 2 },
			words,
		);
		expect([...own.values()]).toEqual(["1", "1.1", "2"]);
	});
	it("finds names that are there twice and levels that are skipped", () => {
		const found = createResolver()(
			read("# A {#x}\n\n### B {#x}\n"),
			{},
			words,
		).problems.map(({ kind }) => kind);
		expect(found.sort()).toEqual(["duplicate", "level"]);
	});
	it("returns the same while only text was written", () => {
		const resolve = createResolver();
		const first = resolve(blocks, { headings: true }, words);
		const typed = blocks.map((block, i) =>
			i === 2
				? { ...block, content: [...(block.content ?? []), { text: "!" }] }
				: block,
		);
		expect(resolve(typed, { headings: true }, words)).toBe(first);
		expect(resolve(typed.slice(1), { headings: true }, words)).not.toBe(first);
	});
	it("is quick in a long document", () => {
		const long: DocBlock[] = Array.from({ length: 10_000 }, (_, i) => ({
			id: `b${i}`,
			type: i % 10 ? "paragraph" : "heading",
			props: { level: 1 + (i % 3) },
			content: [{ text: `text ${i}` }],
		}));
		const resolve = createResolver();
		resolve(long, { headings: true }, words);
		const start = performance.now();
		for (let i = 0; i < 20; i++) resolve(long, { headings: true }, words);
		expect((performance.now() - start) / 20).toBeLessThan(8);
	});
});

describe("tidyReferences", () => {
	const link = referenceTo("a");
	const run = (value: string) => ({ text: value, marks: { link } });
	it("gives back what was typed next to a reference or over it", () => {
		expect(tidyReferences([run("x@y")])).toEqual([
			{ text: "x", marks: {} },
			run("@"),
			{ text: "y", marks: {} },
		]);
		expect(tidyReferences([run("over")])).toEqual([
			{ text: "over", marks: {} },
		]);
		expect(tidyReferences([run("@@")])).toEqual([run("@")]);
	});
	it("leaves everything else alone", () => {
		expect(tidyReferences([run("@"), { text: "a" }])).toBeNull();
		expect(
			tidyReferences([{ text: "see", marks: { link: "#top" } }]),
		).toBeNull();
	});
});

describe("on the way to HTML", () => {
	const blocks = read(`# One {#sec:one}

In short. {.abstract}

See [@](#@fig:a) and [@](#@gone).

Figure: A **picture** {#fig:a}

[TOC]

Plain
`);
	const resolved = createResolver()(blocks, { headings: true }, words);
	const project = createProjector();
	const html = (styles?: Record<string, StyleRule>) =>
		serializeHtml(project(blocks, resolved, styles, "?") as never);

	it("has numbers, references and contents in words", () => {
		expect(html()).toBe(`<h1>1\u2002One</h1>
<p style="font-size:15px;text-indent:2em">In short.</p>
<p>See 图 1-1 and ?.</p>
<p class="caption" style="text-align:center">图 1-1\u2002A <strong>picture</strong></p>
<nav class="toc"><div style="padding-left:0em">1\u2002One</div></nav>
<p>Plain</p>`);
	});
	it("has the styles that were changed, and what was set on one block", () => {
		expect(html({ body: { firstLine: 2, lineHeight: 1.5 } })).toContain(
			'<p style="line-height:1.5;text-indent:2em">Plain</p>',
		);
		const one = { ...blocks[1], props: { ...blocks[1].props, align: "right" } };
		expect(
			serializeHtml(project([one], resolved, undefined, "?") as never),
		).toBe(
			'<p style="font-size:15px;text-align:right;text-align: right">In short.</p>',
		);
	});
	it("gives back the same blocks, for a preview in parts", () => {
		const first = project(blocks, resolved, undefined, "?");
		expect(first[5]).toBe(blocks[5]);
		const again = project([...blocks], resolved, undefined, "?");
		expect(again.every((block, i) => block === first[i])).toBe(true);
		expect(project([blocks[5]], resolved, undefined, "?")[0]).toBe(blocks[5]);
		expect(first.map(({ id }) => id)).toEqual(blocks.map(({ id }) => id));
	});
	it("does not let a document bring its own markup", () => {
		const bad = {
			id: "x",
			type: "paragraph",
			props: { css: '"><img src=x onerror=alert(1)>', entries: [{}] },
			content: [{ text: "x" }],
		};
		expect(serializeHtml([bad] as never)).toBe("<p>x</p>");
	});
});

describe("styles", () => {
	it("says nothing about what a document did not change", () => {
		expect(styleSheet("#x")).not.toContain("yd-s-body");
		expect(styleSheet("#x", { body: { firstLine: 2 } })).toContain(
			"text-indent:calc(2em + var(--fo-first, 0em))",
		);
	});
	it("lets nothing but numbers and colors through", () => {
		const sheet = styleSheet("#x", {
			body: {
				size: "1px}body{display:none" as never,
				color: "red}*{x:y",
				before: 1e9,
			},
		});
		expect(sheet).not.toContain("yd-s-body");
	});
	it("has fonts by name: the body's for the whole document", () => {
		const stack = (font: string) => `<${font}>`;
		const styles = {
			body: { font: { zh: "仿宋", latin: "Times New Roman" } },
			heading1: { font: { zh: "黑体" } },
		};
		const sheet = styleSheet("#x", styles, stack);
		expect(sheet).toContain(
			"#x .fo-page{--fo-cjk:<仿宋>;font-family:<Times New Roman, 仿宋>;--yd-font:<Times New Roman, 仿宋>}",
		);
		expect(sheet).toContain("font-family:<Times New Roman, 黑体>");
		expect(inlineStyle("heading1", styles, stack)).toContain(
			"font-family:<Times New Roman, 黑体>",
		);
		const blocks = read("- a\n\n| b |\n| --- |\n| c |\n");
		const resolved = createResolver()(blocks, {}, words);
		const html = serializeHtml(
			createProjector()(blocks, resolved, styles, "?", stack) as never,
		);
		expect(html.match(/font-family: Times New Roman/g)).toHaveLength(3);
	});
	it("goes from size to size as Word lists them", () => {
		expect(adjusted(16, "size", 1)).toBe(18.67);
		expect(adjusted(31, "size", 1)).toBe(32);
		expect(adjusted(12, "size", -1)).toBe(12);
		expect(sizeName(18.67, true)).toBe("四号");
		expect(sizeName(18.67, false)).toBe("14 pt");
		expect(sizeName(31, true)).toBeUndefined();
	});
	it("numbers headings the Chinese way", () => {
		const blocks = read(
			"# One {#a}\n\n## Two {#b}\n\n### Three\n\n# Four\n\nFigure: x {#f}\n\n[@](#@b) [@](#@a)\n",
		);
		const numbers = (format: "chinese" | "chapter" | "decimal") => {
			const { numbers, byLabel } = createResolver()(
				blocks,
				{ headings: true, format },
				words,
			);
			return [...numbers.values(), byLabel.get("b")?.text];
		};
		expect(numbers("chinese")).toEqual([
			"一、",
			"（一）",
			"1.",
			"二、",
			"图 2-1",
			"“（一）Two”",
		]);
		expect(numbers("chapter").slice(0, 5)).toEqual([
			"第一章",
			"1.1",
			"1.1.1",
			"第二章",
			"图 2-1",
		]);
		expect([1, 10, 11, 20, 35].map(chinese)).toEqual([
			"一",
			"十",
			"十一",
			"二十",
			"三十五",
		]);
	});
	it("keeps the paper in the file, and trusts nothing in it", () => {
		const markdown =
			'---\npage: {"paper":"B5","footer":"word","frame":true}\n---\n\na\n\n<!-- pagebreak numbers=1 -->\n\nb\n';
		const blocks = read(markdown);
		expect(serializeMarkdown(blocks as never)).toBe(markdown);
		expect(blocks[2].props).toEqual({ numbers: true });
		expect(pageOf(blocks[0].props.page)).toMatchObject({
			width: 176,
			height: 250,
			footer: "word",
			frame: true,
		});
		expect(
			pageOf({ paper: "x;}", margin: 9, footer: {}, header: "yes" } as never),
		).toEqual(pageOf(undefined));
		expect(pageOf({ landscape: true })).toMatchObject({
			width: 297,
			top: 31.8,
		});
	});
	it("steps within limits, without dust behind the point", () => {
		expect(adjusted(1.75, "lineHeight", 1)).toBe(1.8);
		expect(adjusted(1, "lineHeight", -1)).toBe(1);
		expect(adjusted(4, "firstLine", 1)).toBe(4);
	});
});
