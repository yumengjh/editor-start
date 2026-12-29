import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../../folio/src/core";
import type { FolioPlugin } from "../../folio/src/plugin";
import { installPlugin } from "../../folio/src/plugin";
import { type DocxInput, type Picture, toDocx } from "./docx";
import { documentPlugin } from "./plugin";
import { createResolver } from "./resolve";
import { pageOf } from "./setup";
import type { DocBlock } from "./types";
import { crc32, zip } from "./zip";

installPlugin(documentPlugin() as unknown as FolioPlugin);

const words = {
	section: (n: string) => `第 ${n} 节`,
	appendix: (n: string) => `附录 ${n}`,
	caption: (kind: string, n: string) =>
		`${kind === "table" ? "表" : kind === "code" ? "代码" : "图"} ${n}`,
};
const PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	),
	(c) => c.charCodeAt(0),
);
const picture: Picture = { bytes: PNG, type: "png", width: 800, height: 400 };

/** Read back with nothing of ours: stored files, one after the other. */
function unzip(bytes: Uint8Array) {
	const view = new DataView(bytes.buffer, bytes.byteOffset);
	const files: Record<string, string> = {};
	for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
		const size = view.getUint32(at + 18, true);
		const name = view.getUint16(at + 26, true);
		const from = at + 30 + name;
		const data = bytes.subarray(from, from + size);
		expect(crc32(data)).toBe(view.getUint32(at + 14, true));
		files[new TextDecoder().decode(bytes.subarray(at + 30, from))] =
			new TextDecoder().decode(data);
		at = from + size;
	}
	return files;
}

function word(blocks: DocBlock[], name: string, more: Partial<DocxInput> = {}) {
	const settings = blocks[0]?.type === "document" ? blocks[0].props : {};
	const { bytes, skipped } = toDocx({
		blocks,
		settings,
		resolved: createResolver()(
			blocks,
			settings.numbering ?? {},
			words as never,
		),
		page: pageOf(settings.page),
		title: "题目 <1>",
		lost: "引用丢失",
		footer: "第 {{n}} 页 共 {{all}} 页",
		pictures: new Map([["a.png", picture]]),
		pageOf: () => 3,
		chinese: true,
		oneLine: 1.3,
		...more,
	});
	// For a check against the format itself, outside of these tests.
	const to = process.env.DOCX_OUT;
	if (to) {
		mkdirSync(to, { recursive: true });
		writeFileSync(`${to}/${name}.docx`, bytes);
	}
	const files = unzip(bytes);
	return { files, skipped, body: files["word/document.xml"] };
}
const read = (markdown: string) => parseMarkdown(markdown) as DocBlock[];
const textIn = (xml: string) =>
	[...xml.matchAll(/<w:t [^>]*>([^<]*)/g)].map(([, text]) => text).join("");

describe("a Word file", () => {
	it("is a ZIP with the checksums that others expect", () => {
		expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
		expect(unzip(zip({ "a.txt": "x", "b/图.txt": "好" }))).toEqual({
			"a.txt": "x",
			"b/图.txt": "好",
		});
	});

	for (const format of ["decimal", "chinese", "chapter"] as const)
		it(`counts by itself, ${format}`, () => {
			const { body, files } = word(
				read(`---
numbering: {"headings":true,"format":"${format}"}
page: {"frame":${format === "chinese"},"header":true}
---

# 一 {#a}

## 二 {#b}

![](a.png)

Figure: 说明 {#f}

见 [@](#@f)、[@](#@b) 和 [@](#@none)。
`),
				`numbers-${format}`,
			);
			expect(body).toContain("SEQ 图 \\* ARABIC \\s 1");
			expect(body).toMatch(/ REF _Ref\d+ \\h /);
			expect(body).toMatch(/ REF _Ref\d+ \\n \\h /);
			expect(body).toContain("引用丢失");
			// The numbers of headings are the list's, not text.
			const said = { decimal: "%1.%2", chinese: "（%2）", chapter: "%1.%2" };
			expect(files["word/numbering.xml"]).toContain(
				`w:lvlText w:val="${said[format]}"`,
			);
			expect(body).not.toMatch(/<w:t [^>]*>1\.1[\s\u2002]*二/);
			expect(files["word/header1.xml"]).toContain("题目 &lt;1&gt;");
		});

	it("takes along whatever a document has", () => {
		const blocks = read(`---
numbering: {"headings":true}
styles: {"body":{"font":{"zh":"仿宋","latin":"Times New Roman"},"size":18.67,"firstLine":2,"lineHeight":1.5}}
---

# 开头

**粗** *斜* ~~删~~ \`code\` [链接](https://example.com/?a=1&b=2) <坏> & "引号"

- 一
  - 二
    1. 三

1. 甲
2. 乙

中间

5. 从五起

- [x] 做完
- [ ] 没做

> 引用

> [!NOTE]
> 提示

\`\`\`js
if (a < b) {
	go();
}
\`\`\`

---

#### 四级

##### 五级

![小图](a.png)

![没有](gone.png)
`);
		const cell = (text: string) => [{ text }];
		blocks.push(
			{
				id: "t",
				type: "table",
				props: {
					rows: [
						[cell("a"), cell("b"), cell("c")],
						[cell("d"), cell(""), cell("e")],
						[cell(""), cell(""), cell("f")],
					],
					align: [null, "right", null],
					merges: [{ row: 1, col: 0, rows: 2, cols: 2 }],
					fills: [{ row: 0, col: 0, rows: 1, cols: 1, color: "#ff000080" }],
				},
			},
			{
				id: "odd",
				type: "paragraph",
				props: { align: "center", lineHeight: 2 },
				content: [
					{ text: "坏\u0001字\uD800符 😀\n下一行\t制表" },
					{
						text: "彩",
						marks: { color: "#f00", bg: "rgb(1, 2, 3)", size: "20px" },
					},
					{ text: "色", marks: { color: "red;}", "x-font": "黑体, Arial" } },
				],
			},
			{ id: "x", type: "drawing", props: {} },
		);
		const { body, skipped, files } = word(blocks, "everything");
		const text = textIn(body);
		for (const part of ["粗", "三", "乙", "从五起", "做完", "提示", "f", "色"])
			expect(text).toContain(part);
		expect(text).toContain("坏字符 😀");
		expect(body).toContain(
			'<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>',
		);
		expect(body).toContain('<w:gridSpan w:val="2"/><w:vMerge/>');
		expect(body).toContain('w:fill="FF0000"');
		expect(body).toContain('w:fill="010203"');
		expect(body).not.toContain("red;");
		expect(files["word/numbering.xml"]).toContain('startOverride w:val="5"');
		expect(files["word/styles.xml"]).toContain('w:eastAsia="仿宋"');
		expect(files["word/styles.xml"]).toContain(
			'w:firstLineChars="200" w:firstLine="560"',
		);
		expect([...skipped]).toEqual([
			["image", 1],
			["drawing", 1],
		]);
	});

	it("moves in the first line of a paragraph, or all of it", () => {
		const text = "段落 <!-- indent: 1 -->";
		const first = 'w:firstLineChars="200" w:firstLine="480"';
		expect(word(read(text), "indent").body).toContain(first);
		const all = word(read(text), "indent-all", { indentAll: true }).body;
		expect(all).toContain('<w:ind w:left="480"/>');
		// On top of what the style of the text moves in already.
		const settings = { styles: { body: { firstLine: 2 } } };
		expect(word(read(text), "indent-styled", { settings }).body).toContain(
			'w:firstLineChars="400"',
		);
	});

	it("starts the numbers of pages after the cover, and has a frame there", () => {
		const { body, files } = word(
			read(`---
page: {"frame":true,"landscape":true}
---

封面

[TOC]

<!-- pagebreak numbers=1 -->

# 一

| a |
| - |
| b |

# 二
`),
			"cover",
		);
		expect(body).toContain("PAGEREF _Ref");
		expect(body.match(/<w:sectPr>/g)).toHaveLength(2);
		expect(body.match(/<w:pgNumType w:start="1"\/>/g)).toHaveLength(1);
		expect(files["word/footer0.xml"]).not.toContain("PAGE");
		expect(files["word/footer1.xml"]).toContain("SECTIONPAGES");
		expect(body).toContain('w:orient="landscape"');
		// The document, and every cell, ends with a paragraph.
		expect(body).not.toMatch(/<\/w:tbl><\/w:tc>|<\/w:tbl><w:sectPr>/);
	});

	it("is there for an empty document", () => {
		const { body } = word([], "empty", { footer: "" });
		expect(body).toMatch(/<w:body><w:p>.*<\/w:p><w:sectPr>/);
	});
});
