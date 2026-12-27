import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown } from "../../folio/src/core";
import type { FolioPlugin } from "../../folio/src/plugin";
import { installPlugin } from "../../folio/src/plugin";
import { toDocx } from "./docx";
import { fromDocx } from "./fromDocx";
import { documentPlugin } from "./plugin";
import { createResolver, type Words } from "./resolve";
import { pageOf } from "./setup";
import type { DocBlock } from "./types";
import { textOf } from "./types";
import { inflate, unzip } from "./unzip";
import { parseXml } from "./xml";
import { zip } from "./zip";

installPlugin(documentPlugin() as unknown as FolioPlugin);

const words: Words = {
	section: (n) => `第 ${n} 节`,
	appendix: (n) => `附录 ${n}`,
	caption: (kind, n) =>
		`${{ figure: "图", table: "表", code: "代码" }[kind]} ${n}`,
};
const NS =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";

let n = 0;
const load = (bytes: Uint8Array) => fromDocx(bytes, words, () => `id${n++}`);
/** A file as Word writes them, with only what matters. */
const file = (body: string, more: Record<string, string> = {}, links = "") =>
	load(
		zip({
			"word/document.xml": `<w:document ${NS}><w:body>${body}</w:body></w:document>`,
			"word/_rels/document.xml.rels": `<Relationships>${Object.keys(more)
				.map(
					(path, i) =>
						`<Relationship Id="f${i}" Type="${REL}/${path.match(/(\w+?)\d*\.xml$/)?.[1]}" Target="${path.slice(5)}"/>`,
				)
				.join("")}${links}</Relationships>`,
			...more,
		}),
	);
const markdown = ({ blocks, settings }: ReturnType<typeof load>, all = false) =>
	serializeMarkdown([
		...(all ? [{ id: "s", type: "document", props: settings }] : []),
		...blocks,
	] as never);
const p = (text: string, props = "", look = "") =>
	`<w:p><w:pPr>${props}</w:pPr><w:r><w:rPr>${look}</w:rPr><w:t>${text}</w:t></w:r></w:p>`;

describe("reading a ZIP", () => {
	it("unpacks what others packed, and nothing that is damaged", () => {
		const random = (seed: number) => {
			let s = seed;
			return () => {
				s = (s * 1103515245 + 12345) & 0x7fffffff;
				return s / 0x7fffffff;
			};
		};
		for (const [size, letters, level] of [
			[0, 1, 6],
			[1, 1, 6],
			[70000, 3, 9],
			[70000, 256, 6],
			[200000, 20, 1],
			[5000, 40, 0],
		]) {
			const r = random(size + letters);
			const data = Uint8Array.from({ length: size }, () =>
				Math.floor(r() * letters),
			);
			const packed = deflateRawSync(data, { level });
			expect(Buffer.from(inflate(packed, size)).equals(data)).toBe(true);
			if (size > 100) {
				expect(() => inflate(packed, size - 1)).toThrow();
				expect(() => inflate(packed.subarray(0, 50), size)).toThrow();
			}
		}
		expect(() => unzip(new Uint8Array(40))).toThrow();
		expect(() => load(zip({ "a.txt": "x" }))).toThrow();
	});
	it("reads XML with what it may contain", () => {
		const { children } = parseXml(
			`<?xml version="1.0"?><!-- <x/> --><a b="1 &gt; 0" c='"'><d/>x &amp; &#x56FE;<![CDATA[<e>]]></a>`,
		);
		expect(children).toHaveLength(1);
		expect(children[0]).toMatchObject({
			name: "a",
			attrs: { b: "1 > 0", c: '"' },
			text: "x & 图<e>",
		});
		expect(children[0].children.map(({ name }) => name)).toEqual(["d"]);
	});
});

describe("a Word file as a document", () => {
	it("makes a style of what most of the text says itself", () => {
		const look =
			'<w:rFonts w:ascii="Times New Roman" w:eastAsia="FangSong"/><w:sz w:val="28"/>';
		const props =
			'<w:spacing w:before="0" w:after="75" w:line="360" w:lineRule="auto"/><w:ind w:firstLineChars="200" w:firstLine="560"/><w:jc w:val="both"/>';
		const found = file(
			p("大部分的文字都是这样的，所以它就是正文 and Latin", props, look) +
				p("再来一段一样的文字，和上面的没有不同 too", props, look) +
				p("小的", props, look.replace("28", "24")) +
				p("另一种字体", props, look.replace("FangSong", "KaiTi")) +
				p("居中", '<w:jc w:val="center"/>', look),
		);
		expect(found.settings.styles?.body).toEqual({
			font: { zh: "仿宋", latin: "Times New Roman" },
			size: 18.67,
			align: "justify",
			// 1.5 lines of Word: each is as high as the font wants it.
			lineHeight: 1.95,
			firstLine: 2,
			before: 0,
			after: 5,
		});
		const [first, , small, other, middle] = found.blocks;
		expect(first).toMatchObject({ type: "paragraph", props: {} });
		expect(first.content).toEqual([
			{ text: "大部分的文字都是这样的，所以它就是正文 and Latin" },
		]);
		expect(small.content?.[0].marks).toEqual({ size: "16px" });
		expect(other.content?.[0].marks).toEqual({
			"x-font": "Times New Roman, 楷体",
		});
		expect(middle.props).toEqual({ align: "center", lineHeight: 1.3 });
	});

	it("opens the frame that a report is in", () => {
		const styles = `<w:styles ${NS}><w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 1"/></w:style></w:styles>`;
		const h = (text: string) => p(text, '<w:pStyle w:val="3"/>');
		const cell = (inside: string) => `<w:tr><w:tc>${inside}</w:tc></w:tr>`;
		const found = file(
			`<w:tbl>${cell(h("一、背景"))}${cell(p("甲") + p("乙"))}${cell(h("二、设计"))}${cell(p("丙"))}</w:tbl>`,
			{ "word/styles.xml": styles },
		);
		expect(found.settings.page?.frame).toBe(true);
		// Typed just as they are counted here: counted from now on.
		expect(found.settings.numbering).toEqual({
			headings: true,
			format: "chinese",
		});
		expect(markdown(found)).toBe("# 背景\n\n甲\n\n乙\n\n# 设计\n\n丙\n");
		// Not when one of them would become another number.
		const odd = file(h("一、背景") + p("甲") + h("三、设计") + p("乙"), {
			"word/styles.xml": styles,
		});
		expect(odd.settings.numbering).toBeUndefined();
		expect(markdown(odd)).toContain("# 三、设计");
	});

	it("keeps a number that was typed under a picture, unless it is the same", () => {
		const picture = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="2634615"/><wp:docPr descr="图片 1"/><a:blip r:embed="i"/></wp:inline></w:drawing></w:r></w:p>`;
		const link = `<Relationship Id="i" Type="${REL}/image" Target="media/a.png"/>`;
		const page =
			'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:left="1803" w:right="1803"/></w:sectPr>';
		const read = (a: string, b: string) =>
			file(
				picture + p(a, '<w:jc w:val="center"/>') + picture + p(b) + page,
				{ "word/media/a.png": "png" } as never,
				link,
			);
		const same = read("图 1 系统", "图2：流程");
		expect(same.blocks.map(({ type }) => type)).toEqual([
			"image",
			"caption",
			"image",
			"caption",
		]);
		expect(same.blocks.map(textOf)[3]).toBe("流程");
		expect(same.blocks[0].props).toEqual({
			src: "word:word/media/a.png",
			alt: "",
			width: 50,
		});
		expect([...same.pictures.keys()]).toEqual(["word:word/media/a.png"]);
		const other = read("图 4-1 系统", "图 4-2 流程");
		expect(other.blocks[1].type).toBe("paragraph");
		expect(textOf(other.blocks[1])).toBe("图 4-1 系统");
	});

	it("reads lists, breaks, links, tables and what it cannot show", () => {
		const numbering = `<w:numbering ${NS}>${[
			["0", "bullet", "•"],
			["1", "decimal", "%1."],
			["2", "chineseCounting", "（%1）"],
		]
			.map(
				([id, format, text]) =>
					`<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl></w:abstractNum><w:num w:numId="${Number(id) + 1}"><w:abstractNumId w:val="${id}"/></w:num>`,
			)
			.join("")}</w:numbering>`;
		const li = (id: number, text: string) =>
			p(text, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`);
		const tc = (text: string, props = "") =>
			`<w:tc><w:tcPr>${props}</w:tcPr>${p(text)}</w:tc>`;
		const found = file(
			li(1, "圆点") +
				li(2, "甲") +
				li(2, "乙") +
				p("中间") +
				li(2, "丙") +
				li(3, "条") +
				p("☑ 做完") +
				`<w:p><w:r><w:t>前</w:t><w:br w:type="page"/><w:t>后</w:t></w:r></w:p>` +
				`<w:p><w:hyperlink r:id="u"><w:r><w:t>链接</w:t></w:r></w:hyperlink><w:del><w:r><w:t>删了</w:t></w:r></w:del><w:ins><w:r><w:t>加的</w:t></w:r></w:ins></w:p>` +
				`<w:tbl><w:tr>${tc("a", '<w:gridSpan w:val="2"/>')}${tc("b")}</w:tr><w:tr>${tc("c", '<w:vMerge w:val="restart"/>')}${tc("d", '<w:shd w:fill="FFEEAA"/>')}${tc("e")}</w:tr><w:tr>${tc("", "<w:vMerge/>")}${tc("f")}${tc("g")}</w:tr></w:tbl>` +
				`<w:p><w:r><w:drawing><c:chart/></w:drawing></w:r><m:oMath><m:r><m:t>x+1</m:t></m:r></m:oMath></w:p>`,
			{ "word/numbering.xml": numbering },
			`<Relationship Id="u" Type="${REL}/hyperlink" TargetMode="External" Target="https://example.com/"/>`,
		);
		expect(
			found.blocks.map(({ type, props }) => [
				type,
				...(props.start ? [props.start] : []),
			]),
		).toEqual([
			["bulleted"],
			["numbered"],
			["numbered"],
			["paragraph"],
			["numbered", 3],
			["paragraph"],
			["todo"],
			["paragraph"],
			["pagebreak"],
			["paragraph"],
			["paragraph"],
			["table"],
			["paragraph"],
		]);
		expect(textOf(found.blocks[5])).toBe("（一）条");
		expect(found.blocks[10].content).toEqual([
			{ text: "链接", marks: { link: "https://example.com/" } },
			{ text: "加的" },
		]);
		const table = found.blocks[11].props;
		expect(table.merges).toEqual([
			{ row: 0, col: 0, rows: 1, cols: 2 },
			{ row: 1, col: 0, rows: 2, cols: 1 },
		]);
		expect(table.fills).toEqual([
			{ row: 1, col: 1, rows: 1, cols: 1, color: "#ffeeaa" },
		]);
		expect(
			table.rows.map((row: DocBlock["content"][]) =>
				row.map((cell) => cell?.map(({ text }) => text).join("")),
			),
		).toEqual([
			["a", "", "b"],
			["c", "d", "e"],
			["", "f", "g"],
		]);
		expect([...found.left]).toEqual([
			["drawing", 1],
			["formula", 1],
		]);
	});

	for (const format of [undefined, "chinese", "chapter"] as const)
		it(`gets back what it wrote, ${format ?? "decimal"}`, () => {
			const markdownOf = `---
styles: {"body":{"font":{"zh":"仿宋","latin":"Times New Roman"},"size":18.67,"align":"justify","lineHeight":1.5,"firstLine":2,"before":0,"after":5}}
numbering: ${JSON.stringify({ headings: true, ...(format && { format }) })}
page: {"margin":"narrow","footer":"word","frame":true}
---

题目 {.title}

<!-- pagebreak -->

[TOC]

<!-- pagebreak numbers=1 -->

# 开头 {#sec:a}

正文里有**粗的**、*斜的*、\`code\` 和[链接](https://example.com/)，见 [@](#@fig:b)、[@](#@sec:c) 和 [@](#@tab:d)。

- 一
  - 二
- 三

1. 甲
2. 乙

- [x] 做完
- [ ] 没做

## 第二级 {#sec:c}

![](https://example.com/a.png)

Figure: 系统结构 {#fig:b}

Table: 结果 {#tab:d}

| 名称 | 值 |
| --- | ---: |
| 甲 | 12 |

> 引用的话

\`\`\`
if (a) {
	b();
}
\`\`\`

# 参考文献 {-}

最后一段。
`;
			const blocks = parseMarkdown(markdownOf) as DocBlock[];
			const { props: settings } = blocks[0];
			const picture = {
				bytes: new Uint8Array(8),
				type: "png",
				width: 600,
				height: 300,
			} as const;
			const { bytes } = toDocx({
				blocks,
				settings,
				resolved: createResolver()(blocks, settings.numbering, words),
				page: pageOf(settings.page),
				title: "题目",
				lost: "?",
				footer: "第 {{n}} 页",
				pictures: new Map([["https://example.com/a.png", picture]]),
				pageOf: () => 1,
				chinese: true,
				oneLine: 1.3,
			});
			const found = load(bytes);
			expect(found.left.size).toBe(0);
			// Names are made anew, and the picture says how wide it is.
			const names = (text: string) => {
				const seen: string[] = [];
				return text
					.replace(/ \{#(?:sec|fig|tab):[\w-]+\}/g, "")
					.replace(/(sec|fig|tab):[\w-]+/g, (name) => {
						if (!seen.includes(name)) seen.push(name);
						return `n${seen.indexOf(name)}`;
					})
					.replace(/!\[.*|<img.*|<figure.*/g, "IMAGE");
			};
			const back = markdown(found, true);
			const text = (all: string) => names(all).split("---\n\n").slice(1).join();
			expect(text(back)).toBe(text(markdownOf));
			expect(found.settings.numbering).toEqual(settings.numbering);
			expect(found.settings.page).toEqual(settings.page);
			expect(found.settings.styles?.body).toEqual(settings.styles.body);
		});

	// The document this was made for: only on a machine that has it.
	const real = process.env.DOCX_REAL ?? "";
	it.skipIf(!existsSync(real))("reads a real one without losing a word", () => {
		const bytes = new Uint8Array(readFileSync(real));
		const start = performance.now();
		const found = load(bytes);
		const ms = Math.round(performance.now() - start);
		const text = (all: string) => all.replace(/[\s\u2002\u3000]/g, "");
		const kinds: Record<string, number> = {};
		for (const { type } of found.blocks) kinds[type] = (kinds[type] ?? 0) + 1;
		const xml = new TextDecoder().decode(
			unzip(bytes).get("word/document.xml")?.(),
		);
		const have = text(
			found.blocks
				.map((block) =>
					block.type === "table"
						? block.props.rows
								.flat(2)
								.map((run: { text: string }) => run.text)
								.join("")
						: block.type === "code"
							? block.props.code
							: textOf(block),
				)
				.join(""),
		);
		const lost = [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gs)]
			.map(([each]) =>
				text(
					[...each.matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)]
						.map(([, t]) => t)
						.join(""),
				),
			)
			.filter((each) => each && !have.includes(each));
		const out = markdown(found, true);
		expect(serializeMarkdown(parseMarkdown(out))).toBe(out);
		// Said rather than expected: it is another document on each machine.
		console.log(
			JSON.stringify({
				ms,
				kinds,
				settings: found.settings,
				left: [...found.left],
			}),
			lost.join("|"),
		);
		if (process.env.DOCX_MD) writeFileSync(process.env.DOCX_MD, out);
	});
});
