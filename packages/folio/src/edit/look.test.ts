import { describe, expect, it } from "vitest";
import { type Block, parseMarkdown } from "../core";
import { partsOf } from "./blocks";
import { type Edit, edit } from "./edit";
import type { Look } from "./look";

/** Blocks named a, b, c …, and what an edit makes of them. */
function open(start: string | Block[]) {
	const blocks = (typeof start === "string" ? parseMarkdown(start) : start).map(
		(block, i) => ({ ...block, id: String.fromCharCode(97 + i) }),
	);
	const run = (...edits: Edit[]) => {
		const done = edit(blocks, edits);
		if (done.wrong !== undefined) return done.wrong;
		const next = done.blocks.map((block) =>
			typeof block === "number" ? blocks[block] : block,
		);
		return partsOf(next).join("").trim();
	};
	const look = (as: Look, ...ids: string[]) =>
		run({ do: "look", look: ids.length ? ids : ["a"], as });
	return { blocks, run, look };
}
const FILE = "yueditor:file/a";
const picture = (props = {}): Block => ({
	id: "a",
	type: "image",
	props: { src: FILE, alt: "猫", ...props },
});
const sticker = (props = {}): Block => ({
	id: "a",
	type: "sticker",
	props: { src: FILE, name: "鱼", width: 0.4, place: "line", ...props },
});

describe("how blocks look", () => {
	it("sets the looks of words, or of all of a block", () => {
		const { look } = open("一段**要紧**的话。\n\n又一段话。");
		expect(
			look({ text: "要紧", color: "red", background: "yellow" }),
		).toContain(
			'<span style="color: #d83931; background-color: #ffd00059">**要紧**</span>',
		);
		expect(look({ size: 19 }, "b")).toContain(
			'<span style="font-size: 19px">又一段话。</span>',
		);
		expect(look({ text: "**要紧**", bold: false })).toContain("一段要紧的话。");
		expect(look({ text: "话", all: true, underline: true }, "a", "b")).toBe(
			"一段**要紧**的<u>话</u>。\n\n又一段<u>话</u>。",
		);
		expect(look({ text: "一段", link: "https://a.cn" })).toContain(
			"[一段](https://a.cn)",
		);
		expect(
			look({ align: "center", line_height: 1.5, indent: 2 }, "b"),
		).toContain(
			"又一段话。 <!-- indent: 2; align: center; line-height: 1.5 -->",
		);
	});

	it("takes looks away again", () => {
		const { look } = open(
			'<span style="color: #d83931; font-size: 19px">红</span> <!-- align: center; line-height: 2 -->',
		);
		expect(
			look({ color: "none", size: 0, align: "left", line_height: 0 }),
		).toBe("红");
	});

	it("sets how heavy words are, apart from bold", () => {
		const { look, run } = open("# 标题\n\n一段**要紧**的话。");
		const light = '# <span style="font-weight: 300">标题</span>';
		expect(look({ weight: 300 })).toContain(light);
		expect(look({ text: "**要紧**", weight: 500 }, "b")).toContain(
			'一段<span style="font-weight: 500">要紧</span>的话。',
		);
		const set = (as: Look): Edit => ({ do: "look", look: ["a"], as });
		expect(run(set({ weight: 300 }), set({ weight: 0 }))).toContain("# 标题");
		expect(run(set({ weight: 300 }), set({ bold: true }))).not.toContain(
			"font-weight",
		);
		expect(look({ weight: 600 })).toContain("300, 400, 500, 700, or 0");
	});

	it("says what is wrong, and does nothing", () => {
		const { look } = open("话和话。\n\n---");
		expect(look({ text: "话", bold: true })).toContain("2 times");
		expect(look({ text: "没有", bold: true })).toContain("not there");
		expect(look({ text: "和", align: "center" })).toContain("looks of words");
		expect(look({ color: "crimson" })).toContain("no color");
		expect(look({ link: "javascript:alert(1)" })).toContain("cannot be a link");
		expect(look({ width: 50 })).toContain("`width` is nothing that a");
		expect(look({ color: "red" }, "b")).toContain("a divider");
		expect(look({})).toContain("what is to be different");
		expect(look({ bold: true }, "z")).toContain("no block z");
	});

	it("indents an item of a list with what is beneath it", () => {
		const { look } = open("- 一\n- 二\n  - 三\n- 四");
		expect(look({ indent: 1 }, "b")).toBe("- 一\n  - 二\n    - 三\n- 四");
		expect(look({ indent: 2 }, "b")).toContain("1 at most");
	});

	it("sets the looks of cells, columns and a table", () => {
		const { look, run } = open(
			"| 名 | 价 |\n| --- | --- |\n| 茶 | 3 |\n| 水 | 1 |",
		);
		expect(look({ cells: "A1:B1", background: "blue", bold: true })).toBe(
			"| **名** | **价** |\n| --- | --- |\n| 茶 | 3 |\n| 水 | 1 |\n<!-- table: fill #3370ff33 A1:B1 -->",
		);
		expect(look({ cells: "B", align: "right" })).toContain("| --- | ---: |");
		expect(look({ text: "茶", background: "green" })).toContain(
			'<span style="background-color: #34c72433">茶</span>',
		);
		const merged: Edit = {
			do: "look",
			look: ["a"],
			as: {
				cells: "a2:a3",
				merge: true,
				header_row: true,
				side_borders: false,
			},
		};
		expect(run(merged)).toContain(
			"<!-- table: header-row; no-side-borders; merge A2:A3 -->",
		);
		expect(
			run(merged, {
				do: "look",
				look: ["a"],
				as: { merge: false, header_row: false, side_borders: true },
			}),
		).not.toContain("<!--");
		const none = look({
			end_borders: false,
			side_borders: false,
			inner_borders: false,
		});
		expect(none).toContain(
			"<!-- table: no-end-borders; no-side-borders; no-inner-borders -->",
		);
		expect(open(none).look({ inner_borders: true })).toContain(
			"<!-- table: no-end-borders; no-side-borders -->",
		);
		expect(look({ cells: "C1", bold: true })).toContain("this table has A1:B3");
		expect(look({ merge: true })).toContain("which `cells`");
		expect(look({ cells: "A1", merge: true })).toContain("One cell alone");
	});

	it("sets the looks of code", () => {
		const { look } = open("```ts\na\nb\nc\n```");
		expect(
			look({
				lines: "1,3",
				background: "green",
				line_numbers: true,
				wrap: true,
			}),
		).toContain("```ts showLineNumbers wrap ins={1,3}");
		expect(look({ language: "js", collapsed: true })).toContain(
			"```js collapsed",
		);
		expect(look({ lines: "4", background: "red" })).toContain("has 3 lines");
		expect(look({ lines: "2", background: "pink" })).toContain("yellow, green");
		expect(look({ background: "red" })).toContain("go together");
	});

	it("sets the size and place of pictures and stickers", () => {
		expect(open([picture()]).look({ width: 50, align: "right" })).toBe(
			`<p align="right"><img src="${FILE}" alt="猫" width="50%"></p>`,
		);
		expect(
			open([picture({ width: 50, align: "left" })]).look({
				width: 0,
				align: "center",
			}),
		).toBe(`![猫](${FILE})`);
		const { look } = open([sticker()]);
		expect(look({ width: 20, align: "center", flip: true })).toContain(
			'width="20%" data-sticker="line center flip"',
		);
		expect(
			look({ place: "free", x: 80, y: 10, rotate: -15, behind: true }),
		).toContain('data-sticker="free x=0.8 y=0.1 rotate=-15 behind"');
		expect(look({ rotate: 5 })).toContain("say `place`");
		// It is told what does put it to the left.
		expect(look({ x: 10 })).toContain("`align` puts it `left`");
		const free = open([sticker({ place: "free", x: 0.5, y: 0.1 })]).look;
		expect(free({ align: "left" })).toContain("a small `x`");
		expect(free({ place: "line", width: 30 })).toContain("line center");
		expect(free({ place: "line", width: 30, align: "left" })).toMatch(
			/data-sticker="line"/,
		);
		expect(look({ width: 2 })).toContain("at least 6");
	});
});

describe("pictures in Markdown", () => {
	const set = (block: Block, markdown: string) =>
		open([block]).run({ do: "set", block: "a", markdown });

	it("keep their size where Markdown says nothing about it", () => {
		const block = picture({ width: 50, align: "right" });
		expect(set(block, `![狗](${FILE})`)).toBe(
			`<p align="right"><img src="${FILE}" alt="狗" width="50%"></p>`,
		);
		expect(set(block, `<img src="${FILE}" alt="猫" width="30%">`)).toBe(
			`<img src="${FILE}" alt="猫" width="30%">`,
		);
	});

	it("stay stickers, with all that belongs to one", () => {
		const block = sticker({ place: "free", x: 0.2, y: 0.1, rotate: 12 });
		const { blocks, run } = open([block]);
		const [as] = partsOf(blocks);
		// The same again is no change.
		expect(edit(blocks, [{ do: "write", markdown: as }])).toMatchObject({
			blocks: [0],
		});
		expect(
			run({ do: "set", block: "a", markdown: as.replace("rotate=12", "flip") }),
		).toContain('data-sticker="free x=0.2 y=0.1 flip"');
		expect(set(block, `![大鱼](${FILE})`)).toBe(
			as.replace("鱼", "大鱼").trim(),
		);
	});

	it("do not change where a sticker says less than it could", () => {
		const bare = { ...sticker(), props: { src: FILE, name: "鱼" } };
		const { blocks } = open([bare]);
		const [as] = partsOf(blocks);
		expect(
			edit(blocks, [{ do: "set", block: "a", markdown: as }]),
		).toMatchObject({ blocks: [0] });
	});
});
