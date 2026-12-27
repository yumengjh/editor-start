import { parseMarkdown } from "@yumg/yueditor/core";
import { partsOf } from "@yumg/yueditor/edit";
import { describe, expect, it, vi } from "vitest";
import { partsOf as markParts } from "../places";
import { textOf } from "../text";
import type { DocBlock, Mark, Place } from "../types";
import type { Asked, Desk, Proposal } from "./host";
import { makeTools } from "./tools";

const paragraph = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const whole = (block: string): Place => ({ kind: "block", block });
const words = (block: string, from: number, to: number): Place => ({
	kind: "text",
	block,
	from,
	to,
});
const set = (block: string, markdown: string) => ({
	do: "set",
	block,
	markdown,
});
const change = (edits: unknown[], mark?: unknown) => ({
	edits,
	why: "说明",
	...(mark !== undefined && { mark }),
});

function fixture(
	original: DocBlock[],
	places: Desk["places"] = "all",
	held = new Set<string>(),
) {
	let blocks = original;
	const marks: Mark[] = [];
	const answers = new Map<string, string>();
	const waits: Asked[] = [];
	const proposals: { next: DocBlock[]; about: Proposal }[] = [];
	const desk: Desk = {
		blocks: () => blocks,
		document: () => original,
		places,
		held: () => held,
		marks: () => marks,
		mark(places, note) {
			const no = marks.length + 1;
			const mark: Mark = {
				no,
				id: `m${no}`,
				note,
				parts: markParts(blocks, places),
				by: "ai",
				at: 0,
			};
			marks.push(mark);
			return mark;
		},
		taken: () => null,
		remark(id, { note, places }) {
			const at = marks.findIndex((mark) => mark.id === id);
			marks[at] = {
				...marks[at],
				...(note !== undefined && { note }),
				...(places && { parts: markParts(original, places) }),
			};
		},
		unmark(ids) {
			for (const id of ids)
				marks.splice(
					marks.findIndex((mark) => mark.id === id),
					1,
				);
			return [];
		},
		answer: (id, text) => void answers.set(id, text),
		answerAt: (id) => answers.get(id) ?? "",
		isBound: () => false,
		changes: () => waits,
		withdraw: (ids) => ids,
		propose(next, about) {
			proposals.push({ next, about });
			blocks = next;
		},
		async ask() {
			return "可以";
		},
		async askFor() {
			return { answer: "不用", allowed: false };
		},
		sees: false,
		today: () => "2026-12-26",
	};
	const tools = new Map(makeTools(desk).map((tool) => [tool.name, tool]));
	const call = (
		name: string,
		args: Record<string, unknown> = {},
		signal = new AbortController().signal,
	) => {
		const tool = tools.get(name);
		if (!tool) throw new Error(`Missing tool ${name}`);
		return tool.run(args, signal);
	};
	return { desk, tools, call, marks, proposals, answers, waits };
}

function parsed(markdown: string, ids: string[]): DocBlock[] {
	return parseMarkdown(markdown).map(
		(block, i) => ({ ...block, id: ids[i] }) as DocBlock,
	);
}

describe("note tools", () => {
	it("reads by heading and continues at the next block without including a sibling section", async () => {
		const blocks = parsed(
			`# 一\n\n${"甲".repeat(410)}\n\n## 二\n\n${"乙".repeat(410)}\n\n# 三\n\n结束`,
			["a", "p", "b", "q", "c", "r"],
		);
		const { call, tools } = fixture(blocks);
		expect(tools.get("read_note")?.begins({}).key).toBe("reading");
		const first = await call("read_note", { section: "a", limit: 500 });
		expect(first.said).toMatchObject({ key: "read", vars: { count: 3 } });
		const page = JSON.parse(first.text);
		expect(page.blocks.map(({ id }: { id: string }) => id)).toEqual([
			"a",
			"p",
			"b",
		]);
		expect(page.next).toBe("q");
		const second = JSON.parse(
			(await call("read_note", { section: "a", from: page.next })).text,
		);
		expect(second.blocks.map(({ id }: { id: string }) => id)).toEqual(["q"]);
		expect(second.next).toBeUndefined();
		expect(await call("read_note", { section: "a", from: "c" })).toMatchObject({
			wrong: true,
			said: { key: "notFound" },
		});
		expect(await call("read_note", { section: "p" })).toMatchObject({
			wrong: true,
		});
	});

	it("cuts a single oversized block, keeps surrogate pairs, and includes the next block id", async () => {
		const text = '你🙂"'.repeat(11_000);
		const { call } = fixture([
			paragraph("big", text),
			paragraph("tail", "结束"),
		]);
		const result = await call("read_note");
		const page = JSON.parse(result.text);
		expect(result.text.length).toBeLessThanOrEqual(40_000);
		expect(page).toMatchObject({
			next: "tail",
			blocks: [{ id: "big", cut: 33_000 }],
		});
		expect(page.blocks[0].markdown).toBe(
			text.slice(0, page.blocks[0].markdown.length),
		);
		expect(page.blocks[0].markdown).not.toMatch(/[\ud800-\udbff]$/);
	});

	it("can read and start an empty note", async () => {
		const { call, proposals } = fixture([]);
		expect(await call("read_note")).toMatchObject({
			text: '{"blocks":[]}',
			said: { key: "readAll" },
		});
		expect(await call("read_note", { from: "absent" })).toMatchObject({
			wrong: true,
		});
		await call(
			"update_blocks",
			change([{ do: "insert", after: "start", markdown: "第一段" }]),
		);
		expect(proposals[0].next.map(textOf)).toEqual(["第一段"]);
	});

	it("ranks matches, returns surrounding text, and pages through blocks in the note", async () => {
		const { call } = fixture([
			paragraph("a", "猫 Blue"),
			paragraph("b", "blue"),
			paragraph("c", "前后"),
		]);
		const reply = await call("search_note", { query: "BLUE 猫", limit: 1 });
		expect(reply.said).toMatchObject({
			key: "find",
			vars: { query: "BLUE 猫", count: 2 },
		});
		expect(JSON.parse(reply.text)).toEqual({
			blocks: [{ id: "a", kind: "paragraph", text: "猫 Blue", after: "blue" }],
			places: 2,
			next: 1,
		});
		expect(
			JSON.parse(
				(await call("search_note", { query: "BLUE 猫", offset: 1 })).text,
			).blocks[0],
		).toMatchObject({ id: "b", before: "猫 Blue", after: "前后" });
		expect(
			JSON.parse(
				(await call("search_note", { query: "BLUE 猫", exact: true })).text,
			).places,
		).toBe(0);
		expect(
			JSON.parse(
				(await call("search_note", { has: ["paragraph"], query: "前后" })).text,
			).places,
		).toBe(1);
	});

	it("asks to reread for a wrong block id or stale Markdown and to disambiguate a repeated original", async () => {
		const { call, proposals } = fixture([paragraph("a", "旧词。旧词。")]);
		for (const result of [
			await call("update_blocks", change([set("bad", "新")])),
			await call("edit_note", change([{ old: "没有", new: "新" }])),
		])
			expect(result).toMatchObject({
				wrong: true,
				text: expect.stringContaining("Read the note again"),
				said: { key: "notFound" },
			});
		expect(
			await call("edit_note", change([{ old: "旧词", new: "新" }])),
		).toMatchObject({ wrong: true, text: expect.stringContaining("2 times") });
		expect(proposals).toEqual([]);
		await call("edit_note", change([{ old: "旧词", new: "新词", all: true }]));
		expect(textOf(proposals[0].next[0])).toBe("新词。新词。");
	});

	it("rejects the whole batch when its second item fails or is held", async () => {
		const original = [paragraph("a", "甲"), paragraph("b", "乙")];
		const { call, proposals, desk } = fixture(original, "all", new Set(["b"]));
		const args = change([set("a", "新甲"), set("absent", "丙")]);
		expect(await call("update_blocks", args)).toMatchObject({
			wrong: true,
			said: { key: "notFound" },
		});
		expect(
			await call("update_blocks", change([set("a", "新甲"), set("b", "新乙")])),
		).toMatchObject({
			wrong: true,
			text: expect.stringContaining("另一处执行"),
			said: { key: "outside" },
		});
		expect(proposals).toEqual([]);
		expect(desk.blocks()).toBe(original);
	});

	it("associates mark numbers and continues editing the latest draft", async () => {
		const original = [paragraph("p", "开头。可改。结尾。")];
		const scope = words("p", 3, 4);
		const { call, desk, proposals } = fixture(original, [scope]);
		desk.mark([scope], "改这里");
		expect(
			await call("edit_note", change([{ old: "可改", new: "小改" }], 88)),
		).toMatchObject({ wrong: true });
		await call(
			"edit_note",
			change([{ old: "可改", new: "小改", why: "精简" }], 1),
		);
		const second = await call(
			"edit_note",
			change([{ old: "小改", new: "再修订" }], [1, 1]),
		);
		expect(second).toMatchObject({
			said: { key: "tried", vars: { count: 1 } },
		});
		expect(proposals.map(({ next }) => textOf(next[0]))).toEqual([
			"开头。小改。结尾。",
			"开头。再修订。结尾。",
		]);
		expect(proposals.map(({ about }) => about.marks)).toEqual([["m1"], ["m1"]]);
		expect(proposals[0].about.reasons.p).toBe("精简");
		expect(
			await call("edit_note", change([{ old: "结尾", new: "错误" }])),
		).toMatchObject({
			wrong: true,
			text: expect.stringContaining("只能改标记 1"),
			said: { key: "outside" },
		});
		expect(textOf(original[0])).toBe("开头。可改。结尾。");
	});

	it("does not let an emptied sentence transfer its permission to the next sentence", async () => {
		const { call, proposals } = fixture(
			[paragraph("p", "头。可改。不能动。")],
			[words("p", 2, 3)],
		);
		expect(
			(await call("edit_note", change([{ old: "可改。", new: "" }]))).wrong,
		).toBeUndefined();
		expect(
			await call("edit_note", change([{ old: "不能动", new: "偷改" }])),
		).toMatchObject({ wrong: true, said: { key: "outside" } });
		expect(proposals.map(({ next }) => textOf(next[0]))).toEqual([
			"头。不能动。",
		]);
	});

	it("allows the whole chain of new blocks beside a whole mark, and rejects inserts elsewhere and moves of partly marked blocks", async () => {
		const blocks = [
			paragraph("a", "甲"),
			paragraph("b", "乙"),
			paragraph("c", "丙"),
		];
		const { call, desk, proposals } = fixture(blocks, [
			whole("b"),
			words("a", 0, 1),
		]);
		expect(
			await call(
				"update_blocks",
				change([{ do: "insert", after: "start", markdown: "不许" }]),
			),
		).toMatchObject({ wrong: true, said: { key: "outside" } });
		expect(
			await call(
				"update_blocks",
				change([{ do: "move", blocks: ["a"], after: "c" }]),
			),
		).toMatchObject({ wrong: true, said: { key: "outside" } });
		await call("update_blocks", change([set("b", "乙\n\n新一\n\n新二")]));
		expect(desk.blocks().map(textOf)).toEqual([
			"甲",
			"乙",
			"新一",
			"新二",
			"丙",
		]);
		expect(proposals).toHaveLength(1);
	});

	it("moves and deletes whole blocks in order and keeps their shared decision metadata", async () => {
		const original = [
			paragraph("a", "甲"),
			paragraph("b", "乙"),
			paragraph("c", "丙"),
		];
		const { call, proposals } = fixture(original, [whole("a"), whole("b")]);
		const result = await call(
			"update_blocks",
			change([
				{ do: "move", blocks: ["b"], after: "start", together: "重排" },
				{ do: "delete", blocks: ["a"], together: "重排", why: "重复了" },
				set("b", "新版乙"),
			]),
		);
		expect(result.said).toMatchObject({ key: "tried", vars: { count: 2 } });
		expect(proposals[0].next.map(({ id }) => id)).toEqual(["b", "c"]);
		expect(textOf(proposals[0].next[0])).toBe("新版乙");
		expect(proposals[0].next[1]).toBe(original[2]);
		expect(proposals[0].about).toMatchObject({
			moved: ["b"],
			reasons: { a: "重复了", b: "说明" },
			together: { a: "重排" },
		});
		expect(proposals[0].about.together.b).toBeUndefined();
	});

	it("uses editor Markdown for tables and code, keeping unmarked cells and lines", async () => {
		const original = parsed(
			"| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n\n```js\nlet a = 1;\nlet b = 2;\n```",
			["t", "c"],
		);
		const { call, desk, proposals } = fixture(original, [
			{ kind: "cells", block: "t", from: [1, 0], to: [1, 0] },
			words("c", 0, 1),
		]);
		const blocks = JSON.parse((await call("read_note")).text).blocks;
		expect(blocks).toMatchObject([
			{
				id: "t",
				kind: "table",
				markdown: expect.stringContaining("| 丙 | 丁 |"),
			},
			{ id: "c", kind: "code", markdown: expect.stringContaining("```js") },
		]);
		await call(
			"edit_note",
			change([
				{ old: "丙", new: "改" },
				{ old: "let a = 1;", new: "let a = 3;" },
			]),
		);
		expect(partsOf(desk.blocks()).join("")).toContain("| 改 | 丁 |");
		expect(desk.blocks()[1].props.code).toBe("let a = 3;\nlet b = 2;");
		for (const old of ["丁", "let b = 2;"])
			expect(
				await call("edit_note", change([{ old, new: "错" }])),
			).toMatchObject({ wrong: true, said: { key: "outside" } });
		expect(proposals).toHaveLength(1);
	});

	it("changes how things look, and only where it may", async () => {
		const original = parsed(
			"开头。可改。\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |",
			["p", "t"],
		);
		const picture: DocBlock = {
			id: "i",
			type: "image",
			props: { src: "data:image/png;base64,AAAA", alt: "猫", width: 40 },
		};
		const free = fixture([...original, picture]);
		const read = JSON.parse((await free.call("read_note")).text).blocks;
		expect(read[2].markdown).toBe(
			'<img src="yueditor:file/i" alt="猫" width="40%">',
		);
		await free.call(
			"format_blocks",
			change([
				{ blocks: ["i"], width: 70.5, align: "right", why: "看得清" },
				{ blocks: ["p"], text: "可改", color: "red", size: 22 },
			]),
		);
		const [{ next, about }] = free.proposals;
		expect(next[2].props).toEqual({
			...picture.props,
			width: 70.5,
			align: "right",
		});
		expect(next[0].content?.[1]).toEqual({
			text: "可改",
			marks: { color: "#d83931", size: "22px" },
		});
		expect(about.reasons.i).toBe("看得清");

		const { call, proposals } = fixture(original, [
			{ kind: "cells", block: "t", from: [1, 0], to: [1, 0] },
			words("p", 3, 5),
		]);
		for (const edit of [
			{ blocks: ["t"], cells: "A1:A2", background: "blue" },
			{ blocks: ["t"], header_row: true },
			{ blocks: ["p"], text: "开头", bold: true },
			{ blocks: ["p"], align: "center" },
		])
			expect(await call("format_blocks", change([edit]))).toMatchObject({
				wrong: true,
				said: { key: "outside" },
			});
		await call(
			"format_blocks",
			change([
				{ blocks: ["t"], cells: "A2", background: "blue", bold: true },
				{ blocks: ["p"], text: "可改", bold: true },
			]),
		);
		expect(partsOf(proposals[0].next).join("").trim()).toBe(
			"开头。**可改**。\n\n| 甲 | 乙 |\n| --- | --- |\n| **丙** | 丁 |\n<!-- table: fill #3370ff33 A2 -->",
		);
		expect(
			await call("format_blocks", change([{ blocks: ["p"], width: "50%" }])),
		).toMatchObject({ wrong: true, text: expect.stringContaining("number") });
	});

	it("offers each version against the same draft, and rejects the entire offer if one is outside", async () => {
		const original = [paragraph("p", "开头。可改。结尾。")];
		const { call, proposals, desk } = fixture(original, [words("p", 3, 4)]);
		const args = {
			block: "p",
			why: "语气",
			versions: [
				{ name: "甲", markdown: "开头。甲。结尾。" },
				{ name: "乙", markdown: "开头。乙。错。" },
			],
		};
		expect(await call("offer_versions", args)).toMatchObject({
			wrong: true,
			said: { key: "outside" },
		});
		expect(proposals).toHaveLength(0);
		args.versions[1].markdown = "开头。乙。结尾。";
		expect(await call("offer_versions", args)).toMatchObject({
			said: { key: "versions", vars: { count: 2 } },
		});
		expect(desk.blocks()).toBe(original);
		const versions = proposals[0].about.versions ?? [];
		expect(
			versions.map(({ option, before, after }) => [
				option,
				before && textOf(before as DocBlock),
				after && textOf(after as DocBlock),
			]),
		).toEqual([
			["甲", "开头。可改。结尾。", "开头。甲。结尾。"],
			["乙", "开头。可改。结尾。", "开头。乙。结尾。"],
		]);
		expect(new Set(versions.map(({ group }) => group)).size).toBe(2);
	});

	it("can reuse a file already in the note and rejects a new external picture source", async () => {
		const original = parsed("![甲](https://example.test/old.png)", ["photo"]);
		const { call, desk, proposals } = fixture(original);
		const read = JSON.parse((await call("read_note")).text).blocks[0].markdown;
		expect(read).toBe("![甲](yueditor:file/photo)");
		expect(
			await call(
				"update_blocks",
				change([set("photo", "![甲](https://example.test/new.png)")]),
			),
		).toMatchObject({ wrong: true });
		expect(proposals).toHaveLength(0);
		await call(
			"edit_note",
			change([{ old: read, new: read.replace("甲", "乙") }]),
		);
		expect(desk.blocks()[0].props).toMatchObject({
			alt: "乙",
			src: "https://example.test/old.png",
		});
	});

	it("requires a unique quote, accepts whole blocks, and records a mark answer without editing", async () => {
		const { call, marks, proposals, answers } = fixture(
			[paragraph("a", "开头。相同。"), paragraph("b", "相同。相同。")],
			[],
		);
		for (const block of [undefined, "b"]) {
			const input = { quote: "相同", note: "说明", ...(block && { block }) };
			expect(await call("mark", { marks: [input] })).toMatchObject({
				wrong: true,
				text: expect.stringContaining("more than once"),
			});
		}
		expect(
			await call("mark", {
				marks: [
					{ quote: "", note: "整段", block: "b" },
					{ quote: "不见了", note: "无" },
				],
			}),
		).toMatchObject({ wrong: true });
		expect(marks).toHaveLength(0);
		expect(
			await call("mark", {
				marks: [
					{ quote: "相同", note: "词", block: "a" },
					{ quote: "", note: "整段", block: "b" },
				],
			}),
		).toMatchObject({ said: { key: "marked", vars: { count: 2 } } });
		expect(marks.map(({ parts }) => parts[0])).toMatchObject([
			{ kind: "text", from: 3, to: 5 },
			{ kind: "block", block: "b" },
		]);
		expect(await call("answer_mark", { mark: 8, text: "不对" })).toMatchObject({
			wrong: true,
		});
		expect(await call("answer_mark", { mark: 2, text: "解释" })).toMatchObject({
			said: { key: "answered", vars: { no: 2 }, detail: "解释" },
		});
		expect(answers.get("m2")).toBe("解释");
		expect(proposals).toEqual([]);
	});

	it("lists, changes and removes marks, and puts no second one where one is", async () => {
		const { call, marks, desk } = fixture([
			paragraph("a", "第一句。第二句。"),
			paragraph("b", "别处"),
		]);
		const first = { quote: "第一句。", note: "绕" };
		await call("mark", { marks: [first] });
		// With or without its full stop it is the same sentence.
		for (const quote of ["第一句。", "第一句"])
			expect(
				await call("mark", { marks: [{ quote, note: "另一种说法" }] }),
			).toMatchObject({
				wrong: true,
				text: expect.stringMatching(/Mark 1 .*offer_versions/),
			});
		const twice = { quote: "别处", note: "x" };
		expect(await call("mark", { marks: [twice, twice] })).toMatchObject({
			wrong: true,
		});
		expect(marks).toHaveLength(1);
		await call("mark", { marks: [{ quote: "第二句", note: "" }] });
		marks[1].by = "me";
		await call("answer_mark", { mark: 1, text: "拆成两句" });
		expect(JSON.parse((await call("list_marks")).text)).toEqual({
			marks: [
				{
					mark: 1,
					by: "you",
					blocks: ["a"],
					quote: "第一句。",
					note: "绕",
					answer: "拆成两句",
				},
				{ mark: 2, by: "user", blocks: ["a"], quote: "第二句" },
			],
		});

		expect(
			await call("update_mark", { mark: 1, note: "太绕", block: "b" }),
		).toMatchObject({ said: { key: "remarked", vars: { no: 1 } } });
		expect(marks[0]).toMatchObject({
			note: "太绕",
			parts: [{ kind: "block", block: "b" }],
		});
		for (const args of [
			{ mark: 1 },
			{ mark: 9, note: "x" },
			{ mark: 1, quote: "没有" },
			{ mark: 1, quote: "第二句" },
		])
			expect(await call("update_mark", args)).toMatchObject({ wrong: true });

		desk.taken = ({ no }) => (no === 2 ? "writing" : null);
		expect(await call("remove_marks", { marks: [1, 2] })).toMatchObject({
			wrong: true,
			text: expect.stringContaining("writing"),
		});
		expect(marks).toHaveLength(2);
		desk.taken = () => null;
		expect((await call("remove_marks", { marks: [2, 1, 2] })).text).toBe(
			'{"removed":[2,1]}',
		);
		expect(marks).toHaveLength(0);
	});

	it("lists what waits, and takes back only that and only in its places", async () => {
		const { call, waits } = fixture(
			[paragraph("a", "甲"), paragraph("b", "乙")],
			[whole("a")],
		);
		const one = (id: string, more: Partial<Asked>): Asked => ({
			change: {
				id: `block ${id}`,
				group: id,
				before: paragraph(id, "旧"),
				after: paragraph(id, "新"),
				place: [null],
			} as Asked["change"],
			state: "waiting",
			own: false,
			...more,
		});
		waits.push(one("a", {}), one("b", {}), one("c", { state: "accepted" }));
		const listed = JSON.parse((await call("list_changes")).text).changes;
		expect(listed).toMatchObject([
			{ block: "a", state: "waiting", before: "旧", after: "新" },
			{ block: "b" },
		]);
		expect(
			JSON.parse((await call("list_changes", { all: true })).text).changes,
		).toHaveLength(3);
		for (const blocks of [["b"], ["c"], ["a", "nowhere"]])
			expect(await call("withdraw_changes", { blocks })).toMatchObject({
				wrong: true,
			});
		expect(await call("withdraw_changes", { blocks: ["a"] })).toMatchObject({
			text: '{"withdrawn":["a"]}',
			said: { key: "withdrawn", vars: { count: 1 } },
		});
	});

	it("counts a note, a part of it, and words in it", async () => {
		const blocks = parsed(
			"# 一\n\n定价 100，定价\n\n- [x] 问定价\n\n# 二\n\n完",
			["a", "b", "c", "d", "e"],
		);
		const { call } = fixture(blocks);
		const count = async (args: Record<string, unknown>) =>
			JSON.parse((await call("count_note", args)).text);
		expect(await count({ phrases: ["定价", "没有"] })).toMatchObject({
			words: 11,
			blocks: 5,
			kinds: { heading: 2, paragraph: 2, todo: 1 },
			todos: { done: 1, open: 0 },
			found: [
				{ phrase: "定价", times: 3 },
				{ phrase: "没有", times: 0 },
			],
		});
		const second = await count({ section: "d" });
		expect(second).toMatchObject({ words: 2, blocks: 2 });
		expect(second).not.toHaveProperty("todos");
		expect(second).not.toHaveProperty("found");
		expect(await call("count_note", { section: "b" })).toMatchObject({
			wrong: true,
		});
	});

	it("does not mark words that are only proposed", async () => {
		const { call, marks } = fixture([paragraph("a", "旧文")]);
		await call("edit_note", change([{ old: "旧文", new: "新文" }]));
		expect(
			await call("mark", { marks: [{ quote: "新文", note: "x" }] }),
		).toMatchObject({
			wrong: true,
			text: expect.stringContaining("only proposed"),
		});
		expect(marks).toHaveLength(0);
	});

	it("awaits the user's answer and propagates the same rejection on stop", async () => {
		const { call, desk } = fixture([]);
		let respond: (answer: string) => void = () => {};
		desk.ask = (question, options) => {
			expect([question, options]).toEqual(["继续吗？", ["可以", "停"]]);
			return new Promise((resolve) => {
				respond = resolve;
			});
		};
		const result = call("ask_user", {
			question: "继续吗？",
			choices: ["可以", "停"],
		});
		respond("可以");
		expect(await result).toMatchObject({
			text: '{"answer":"可以"}',
			said: { key: "asked" },
		});
		const stopped = new Error("stopped");
		desk.ask = async () => {
			throw stopped;
		};
		await expect(call("ask_user", { question: "继续吗？" })).rejects.toBe(
			stopped,
		);
		const controller = new AbortController();
		controller.abort(stopped);
		await expect(call("read_note", {}, controller.signal)).rejects.toBe(
			stopped,
		);
	});

	it("returns wrong for missing, extra, ill-typed and out-of-range parameters", async () => {
		const { call, proposals } = fixture([paragraph("p", "原文")]);
		const bad: [string, Record<string, unknown>][] = [
			["read_note", { id: "p" }],
			["read_note", { limit: 499 }],
			["read_note", { limit: 40_001 }],
			["search_note", { exact: "true" }],
			["search_note", {}],
			["edit_note", { edits: [] }],
			["edit_note", change([{ old: "", new: "a" }])],
			["edit_note", change([{ old: "原文", new: 42 }])],
			["edit_note", change([{ old: "原文", new: "新文", extra: true }])],
			["edit_note", change([], ["1"])],
			["update_blocks", change([{ do: "set", block: "p" }])],
			["update_blocks", change([{ ...set("p", "新文"), after: "start" }])],
			[
				"update_blocks",
				change([{ do: "move", blocks: ["p", "p"], after: "start" }]),
			],
			[
				"offer_versions",
				{ block: "p", why: "说明", versions: [{ name: "一", markdown: "甲" }] },
			],
			[
				"mark",
				{
					marks: Array.from({ length: 21 }, () => ({
						quote: "原文",
						note: "说明",
					})),
				},
			],
			["answer_mark", { mark: 1 }],
			["ask_user", { question: "继续吗？", choices: ["1"] }],
		];
		for (const [name, args] of bad)
			expect(
				await call(name, args),
				JSON.stringify([name, args]),
			).toMatchObject({ wrong: true, said: { key: "wrong" } });
		expect(proposals).toHaveLength(0);
	});

	describe("make_picture", () => {
		const made = { mime: "image/webp", base64: "BBBB" };
		const src = "data:image/webp;base64,BBBB";
		const boat = { prompt: "A boat at sea", alt: "船", why: "配图" };
		const old: DocBlock = {
			id: "i",
			type: "image",
			props: { src: "data:image/png;base64,AAAA", alt: "旧的", width: 320 },
		};
		function painting(
			blocks = [paragraph("a", "甲"), old, paragraph("b", "乙")],
			places?: Desk["places"],
		) {
			const { desk, proposals } = fixture(blocks, places);
			const paint = vi.fn<NonNullable<Desk["paint"]>>(async () => made);
			const tool = makeTools({ ...desk, paint }).find(
				({ name }) => name === "make_picture",
			);
			if (!tool) throw new Error("Missing tool");
			const { signal } = new AbortController();
			return {
				paint,
				proposals,
				call: (args: Record<string, unknown>) => tool.run(args, signal),
			};
		}

		it("is there only where the user has a model for it", () => {
			const { tools } = fixture([paragraph("a", "甲")]);
			expect(tools.has("make_picture")).toBe(false);
			expect(() => painting()).not.toThrow();
		});

		it.each([
			[undefined, 3],
			["start", 0],
			["a", 1],
		])("proposes it as a new block after %s", async (after, at) => {
			const { call, paint, proposals } = painting();
			expect(
				await call({ ...boat, shape: "wide", ...(after && { after }) }),
			).toMatchObject({ said: { key: "painted", detail: boat.prompt } });
			expect(paint).toHaveBeenCalledWith(
				{ prompt: boat.prompt, shape: "wide", from: undefined },
				expect.any(AbortSignal),
			);
			expect(proposals).toHaveLength(1);
			expect(proposals[0].next).toHaveLength(4);
			expect(proposals[0].next[at]).toMatchObject({
				type: "image",
				props: { src, alt: "船" },
			});
			expect(proposals[0].about.why).toBe("配图");
		});

		it("links to one that the page may not read, and says so", async () => {
			const url = "https://files.example.test/1.png";
			for (const where of [{}, { from: "i" }]) {
				const { desk, proposals } = fixture([paragraph("a", "甲"), old]);
				const tool = makeTools({ ...desk, paint: async () => ({ url }) }).find(
					({ name }) => name === "make_picture",
				);
				if (!tool) throw new Error("Missing tool");
				const said = await tool.run(
					{ ...boat, ...where },
					new AbortController().signal,
				);
				expect(said).toMatchObject({ said: { key: "linked" } });
				expect(JSON.parse(said.text).note).toContain("only as a link");
				// Where it is is none of the model's business.
				expect(said.text).not.toContain(url);
				expect(proposals[0].next.some(({ props }) => props.src === url)).toBe(
					true,
				);
			}
		});

		it("puts one into an empty note", async () => {
			const { call, proposals } = painting([]);
			await call(boat);
			expect(proposals[0].next).toMatchObject([
				{ type: "image", props: { src } },
			]);
		});

		it("changes a picture in its place, and keeps the rest of it", async () => {
			const { call, paint, proposals } = painting();
			await call({ ...boat, from: "i" });
			expect(paint.mock.calls[0][0]).toEqual({
				prompt: boat.prompt,
				shape: "square",
				from: { mime: "image/png", base64: "AAAA" },
			});
			expect(proposals[0].next.map(({ id }) => id)).toEqual(["a", "i", "b"]);
			expect(proposals[0].next[1].props).toEqual({
				src,
				alt: "船",
				width: 320,
			});
		});

		it("makes none for what cannot be done: each costs money", async () => {
			const { call, paint, proposals } = painting();
			for (const args of [
				{ ...boat, from: "a" },
				{ ...boat, from: "none" },
				{ ...boat, prompt: "" },
				{ ...boat, shape: "round" },
				{ prompt: boat.prompt },
			])
				expect(await call(args), JSON.stringify(args)).toMatchObject({
					wrong: true,
				});
			expect(paint).not.toHaveBeenCalled();
			expect(proposals).toHaveLength(0);
		});

		it("passes on why there is no picture", async () => {
			const { call, paint, proposals } = painting();
			paint.mockResolvedValueOnce("The picture was not made (money).");
			expect(await call(boat)).toMatchObject({
				wrong: true,
				text: "The picture was not made (money).",
				said: { key: "paintFailed" },
			});
			expect(proposals).toHaveLength(0);
		});
	});

	it("keeps the original text outside scope in every draft, seed 412826", async () => {
		let seed = 412826;
		function pick(max: number) {
			seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
			return (seed >>> 8) % max;
		}
		const original = [
			paragraph("a", "独立甲。"),
			paragraph("p", "**"),
			paragraph("b", "独立乙。"),
		];
		original[1].content = [
			{ text: "不能改。", marks: { bold: true } },
			{ text: "中间。不能动。" },
		];
		const { call, desk, proposals } = fixture(
			original,
			[words("p", 4, 5)],
			new Set(["b"]),
		);
		const frozen = JSON.stringify(original);
		for (let turn = 0; turn < 150; turn++) {
			const word = `中${turn}。`;
			const candidate = `**不能改。**${word}不能动。`;
			const here = textOf(desk.blocks()[1]);
			switch (pick(8)) {
				case 0:
					await call("update_blocks", change([set("p", candidate)]));
					break;
				case 1:
					await call(
						"edit_note",
						change([{ old: here.slice(4, -4), new: word }]),
					);
					break;
				case 2:
					await call(
						"update_blocks",
						change([set("p", candidate.replace("不能改", "改了"))]),
					);
					break;
				case 3:
					await call(
						"update_blocks",
						change([set("p", candidate), set("b", "不许")]),
					);
					break;
				case 4:
					await call(
						"update_blocks",
						change([{ do: "insert", after: "p", markdown: word }]),
					);
					break;
				case 5:
					await call(
						"update_blocks",
						change([{ do: "move", blocks: ["p"], after: "start" }]),
					);
					break;
				case 6:
					await call("update_blocks", change([set("a", word)]));
					break;
				case 7:
					await call("offer_versions", {
						block: "p",
						why: "两个",
						versions: [
							{ name: "甲", markdown: candidate },
							{ name: "乙", markdown: candidate.replace("不能动", "偷改") },
						],
					});
					break;
			}
			expect(JSON.stringify(original)).toBe(frozen);
		}
		expect(proposals.length).toBeGreaterThan(10);
		for (const { next, about } of proposals) {
			expect(next.map(({ id }) => id)).toEqual(["a", "p", "b"]);
			expect(next[0]).toEqual(original[0]);
			expect(next[2]).toEqual(original[2]);
			for (const draft of [
				next[1],
				...(about.versions ?? []).map(({ after }) => after as DocBlock),
			]) {
				expect(partsOf([draft])[0].trimEnd()).toMatch(
					/^\*\*不能改。\*\*中\d+。不能动。$/,
				);
			}
		}
	});
});
