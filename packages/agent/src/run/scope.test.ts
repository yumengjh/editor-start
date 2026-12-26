import { describe, expect, it } from "vitest";
import type { DocBlock, Place, Run } from "../types";
import { allowed, check } from "./scope";

const free = new Set<string>();
function paragraph(text: string, id = "p"): DocBlock {
	return { id, type: "paragraph", props: {}, content: [{ text }] };
}
function words(from: number, to: number, block = "p"): Place {
	return { kind: "text", block, from, to };
}

describe("scope", () => {
	it("expands a text mark to its sentence, using the exclusive end of the selection", () => {
		const before = paragraph("甲说了。乙问了。丙回答。");
		const scope = allowed([words(4, 8)], [before]);
		expect(
			check(
				{ before, after: paragraph("甲说了。乙提了两个问题。丙回答。") },
				scope,
				free,
			),
		).toBeNull();
		expect(
			check(
				{ before, after: paragraph("甲说了。乙问了。丙沉默。") },
				scope,
				free,
			),
		).toMatch(/文字范围/);
		expect(
			check(
				{ before, after: paragraph("甲改了。乙改了。丙回答。") },
				scope,
				free,
			),
		).toMatch(/文字范围/);
	});

	it("permits edits in disjoint sentences and preserves the gap and its formatting", () => {
		const gap = { text: "此处不动。", marks: { bold: true } };
		const before = paragraph("");
		before.content = [{ text: "第一句。" }, gap, { text: "第三句。" }];
		const scope = allowed([words(9, 10), words(1, 2)], [before]);
		const change = (runs: Run[]) =>
			check({ before, after: { ...before, content: runs } }, scope, free);
		expect(
			change([{ text: "改得长一点。" }, gap, { text: "短。" }]),
		).toBeNull();
		expect(
			change([{ text: "改。" }, { text: gap.text }, { text: "短。" }]),
		).toMatch(/格式/);
		expect(
			change([{ text: "改。" }, { ...gap, text: "换掉。" }, { text: "短。" }]),
		).toMatch(/文字范围/);
		expect(
			change([
				{ text: `改。${gap.text}` },
				{ ...gap, text: "此处" },
				{ ...gap, text: "不动。" },
				{ text: "短。" },
			]),
		).toBeNull();
	});

	it("protects sentence edges, props and format while allowing a sentence to be emptied", () => {
		const before = paragraph("");
		const opening = {
			text: "开头。",
			marks: { bold: true, link: { url: "/note" } },
		};
		before.content = [opening, { text: "可改。结尾。" }];
		const scope = allowed([words(3, 4)], [before]);
		const after = { ...before, content: [opening, { text: "结尾。" }] };
		expect(check({ before, after }, scope, free)).toBeNull();
		expect(
			check({ before, after: { ...after, props: { indent: 1 } } }, scope, free),
		).toMatch(/块属性/);
		expect(
			check(
				{ before, after: { ...after, content: [{ text: "开头。结尾。" }] } },
				scope,
				free,
			),
		).toMatch(/格式/);
		expect(check({ before }, scope, free)).toMatch(/保留/);
	});

	it("uses a code line for code text and preserves the newline and other props", () => {
		const before = {
			id: "code",
			type: "code",
			props: { code: "a(); b();\nc();", lang: "js" },
		};
		const scope = allowed([words(1, 2, "code")], [before]);
		const editCode = (code: string, lang = "js") =>
			check(
				{ before, after: { ...before, props: { code, lang } } },
				scope,
				free,
			);
		expect(editCode("x();\nc();")).toBeNull();
		expect(editCode("x();c();")).toMatch(/文字范围/);
		expect(editCode("x();\nz();")).toMatch(/文字范围/);
		expect(editCode("x();\nc();", "ts")).toMatch(/块属性/);
	});

	it("allows selected table cells only, including when the format alone changes", () => {
		const rows: Run[][][] = [
			[[{ text: "A" }], [{ text: "B" }]],
			[[{ text: "C" }], [{ text: "D" }]],
		];
		const before = { id: "t", type: "table", props: { rows, widths: [1, 2] } };
		const scope = allowed(
			[{ kind: "cells", block: "t", from: [1, 0], to: [0, 0] }],
			[before],
		);
		const editRows = (next: Run[][][]) =>
			check(
				{
					before,
					after: { ...before, props: { ...before.props, rows: next } },
				},
				scope,
				free,
			);
		expect(
			editRows([
				[[], rows[0][1]],
				[[{ text: "new" }], rows[1][1]],
			]),
		).toBeNull();
		expect(
			editRows([[rows[0][0], [{ text: "B", marks: { bold: true } }]], rows[1]]),
		).toMatch(/单元格/);
		expect(editRows([rows[0]])).toMatch(/表格结构/);
	});

	it("requires whole-block permission to delete a block, or to insert one beside it", () => {
		const before = paragraph("正文。");
		const newBlock = paragraph("新段落。", "new");
		const scope = allowed([{ kind: "block", block: "p" }], [before]);
		expect(check({ before }, scope, free)).toBeNull();
		expect(check({ after: newBlock }, scope, free)).toMatch(/插入/);
		expect(check({ after: newBlock, beside: ["p"] }, scope, free)).toBeNull();
		expect(check({ after: newBlock, beside: ["x", "y"] }, scope, free)).toMatch(
			/插入/,
		);
		expect(
			check(
				{ after: newBlock, beside: ["p"] },
				allowed([words(0, 1)], [before]),
				free,
			),
		).toMatch(/插入/);
		expect(
			check({ after: newBlock }, allowed("all", [before]), free),
		).toBeNull();
		expect(check({ before, after: newBlock }, "all", free)).toMatch(/编号/);
	});

	it("respects active cards even for the entire document and ignores missing or lost marks", () => {
		const before = paragraph("正文。");
		const after = paragraph("新正文。");
		const scope = allowed(
			[
				{ kind: "block", block: "gone" },
				{ ...words(1, 2), lost: true },
				words(Number.NaN, 2),
			],
			[before],
		);
		expect(check({ before, after }, scope, free)).toMatch(/标记/);
		const held = new Set(["p"]);
		expect(check({ before, after }, "all", held)).toMatch(/正在/);
		expect(check({ before }, "all", held)).toMatch(/正在/);
		expect(check({ after }, "all", held)).toMatch(/正在/);
	});
});
