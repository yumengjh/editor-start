import { describe, expect, it } from "vitest";
import type { DocBlock, Mark } from "../types";
import {
	askMessage,
	changedSince,
	documentMessage,
	systemPrompt,
} from "./context";

const paragraph = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const heading = (id: string, text: string, level = 1): DocBlock => ({
	...paragraph(id, text),
	type: "heading",
	props: { level },
});

describe("model context", () => {
	it("keeps the prompt stable for the same language and access, with notes treated as data", () => {
		const options = {
			language: "中文",
			readOnly: false,
			today: "2026-12-26",
		};
		const prompt = systemPrompt(options);
		expect(systemPrompt({ ...options })).toBe(prompt);
		for (const words of [
			"one note",
			"reference material",
			"review and accept",
			"why",
			"ask_user",
			"without editing",
			"中文",
			"external links",
			"2026-12-26",
		])
			expect(prompt).toContain(words);
		expect(systemPrompt({ ...options, readOnly: true })).toContain("read-only");
	});

	it("includes an outline and complete numbered Markdown for a short or empty note", () => {
		const blocks = [
			heading("h", "简介"),
			paragraph("p", "正文。"),
			{ id: "c", type: "code", props: { language: "js", code: "let x = 1;" } },
		];
		const message = documentMessage(blocks);
		expect(message).toContain("Outline:\n# [h] 简介");
		expect(message).toContain(
			"[h]\n# 简介\n\n[p]\n正文。\n\n[c]\n```js\nlet x = 1;\n```",
		);
		expect(documentMessage([])).toBe(
			"Outline:\n\nNote (block IDs in brackets):\n",
		);
	});

	it("keeps the outline and nearby sections for a long note, in document order", () => {
		const blocks = [
			heading("h1", "远处"),
			paragraph("big", "🙂".repeat(21_000)),
			heading("h2", "前节"),
			paragraph("before", "前面的字"),
			heading("h3", "当前节"),
			paragraph("picked", "选中的字"),
			heading("h4", "后节"),
			paragraph("after", "后面的字"),
		];
		const context = documentMessage(blocks, { focus: ["gone", "picked"] });
		expect(context.length).toBeLessThanOrEqual(40_000);
		for (const id of ["h1", "h2", "h3", "h4"])
			expect(context).toContain(`# [${id}]`);
		expect(context).toMatch(/\[before\][\s\S]*\[picked\][\s\S]*\[after\]/);
		expect(context).not.toContain("[big]");
		expect(context).toContain("read_note");
		expect(documentMessage(blocks)).not.toContain("[picked]");
	});

	it("includes a clipped preview if the focused block itself exceeds the limit", () => {
		const message = documentMessage([paragraph("big", "🙂".repeat(21_000))], {
			focus: ["big"],
		});
		expect(message.length).toBeLessThanOrEqual(40_000);
		expect(message).toContain("[big]\n🙂");
		expect(message).not.toMatch(/[\ud800-\udbff]…/);
	});

	it("reports changed, added, moved and removed blocks, clipping individual previews", () => {
		const a = paragraph("a", "留着");
		const b = paragraph("b", "旧文");
		const c = paragraph("c", "删除");
		const d = paragraph("d", "移走");
		const before = [a, b, c, d];
		expect(
			changedSince(
				before,
				before.map((block) => ({ ...block })),
			),
		).toBe("");
		const changed = changedSince(before, [
			d,
			a,
			paragraph("b", "改了"),
			paragraph("e", "🙂".repeat(300)),
		]);
		expect(changed).toContain("[b]\n改了");
		expect(changed).toContain("[c] 已删除");
		expect(changed).toContain("[d] 已移动\n移走");
		expect(changed).toContain(`[e]\n${"🙂".repeat(250)}…`);
		expect(changed).not.toContain("[a]");
	});

	it("appends only supplied context to the user's exact words", () => {
		const mark: Mark = {
			id: "m",
			no: 2,
			by: "me",
			at: 0,
			note: "精简",
			parts: [
				{
					kind: "text",
					block: "p",
					from: 0,
					to: 2,
					quote: "原文",
					around: ["", "。"],
				},
				{ kind: "block", block: "q", quote: "别处", lost: true },
			],
		};
		expect(askMessage({ text: "  再短一点  ", decided: {}, others: [] })).toBe(
			"  再短一点  ",
		);
		const message = askMessage({
			text: "继续",
			marks: [mark],
			changed: "[p] 新文",
			decided: { accepted: ["改动一"], rejected: ["改动二：语气不合适"] },
			others: ["③ 第三段"],
		});
		expect(message).toBe(
			'继续\n\n[标记 2：[p] "原文"，[q] "别处"（原文已变），留言 "精简"\n正文有变化：\n[p] 新文\n已接受：改动一\n已拒绝：改动二：语气不合适\n另外还在做，不要碰：③ 第三段]',
		);
	});
});
