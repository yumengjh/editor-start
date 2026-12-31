import { type BlockSchema, registerSchema } from "@yumg/yueditor/core";
import {
	type Box,
	PageLayout,
	type PageTool,
	type PlacedBlock,
} from "@yumg/yueditor/edit";
import { expect, it } from "vitest";
import { textOf } from "../text";
import type { DocBlock } from "../types";
import type { Desk } from "./host";
import { makeTools } from "./tools";

const paragraph = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});

/**
 * A page where a letter is 2 wide and 4 high and a line holds 50 of them, or 25
 * on a phone; blocks are 2 apart. A free sticker is where its props say.
 */
function laidOut(blocks: readonly DocBlock[], narrow: boolean): PageLayout {
	const wide = narrow ? 25 : 50;
	const letter = 100 / wide;
	let y = 0;
	return new PageLayout(
		blocks.map((block): PlacedBlock => {
			const top = y;
			const base = { id: block.id, type: block.type, line: top, parts: [] };
			if (block.type === "sticker" && block.props.place === "free") {
				const {
					x,
					y: down,
					width,
					ratio,
				} = block.props as Record<string, number>;
				const w = width * 100;
				const box: Box = {
					x: x * 100 - w / 2,
					y: top + down * 100 - w / ratio / 2,
					w,
					h: w / ratio,
				};
				return {
					...base,
					floats: true,
					box: { x: 0, y: top, w: 100, h: 0 },
					end: top,
					text: "",
					letters: [],
					solids: [box],
				};
			}
			const text = textOf(block);
			const letters = [...text].map((_, i) => ({
				x: (i % wide) * letter,
				y: top + Math.floor(i / wide) * 5,
				w: letter,
				h: 4,
			}));
			const h = Math.ceil(text.length / wide) * 5;
			y += h + 2;
			return {
				...base,
				floats: false,
				box: { x: 0, y: top, w: 100, h },
				end: y,
				text,
				letters,
				solids: [],
			};
		}),
		narrow ? 350 : 700,
	);
}

function open(start: DocBlock[], more: Partial<Desk> = {}) {
	let blocks = start;
	const asked: (number | undefined)[] = [];
	const desk = {
		blocks: () => blocks,
		document: () => start,
		places: "all",
		held: () => new Set(),
		marks: () => [],
		propose(next: DocBlock[]) {
			blocks = next;
		},
		sees: false,
		today: () => "2026-12-30",
		stickers: {
			all: async () => [{ id: "s", name: "开心", pack: "", src: "/s.svg" }],
			look: async () => null,
			copy: async () => ({ src: "/s.svg", ratio: 2 }),
		},
		measure: async ({
			blocks,
			width,
		}: {
			blocks: DocBlock[];
			width?: number;
		}) => {
			asked.push(width);
			return laidOut(blocks, width !== undefined);
		},
		...more,
	} as unknown as Desk;
	const tools = makeTools(desk);
	return {
		tools,
		asked,
		now: () => blocks,
		async run(name: string, args: object) {
			const tool = tools.find((each) => each.name === name);
			const made = await tool?.run(
				{ why: "x", ...args },
				new AbortController().signal,
			);
			if (!made) throw new Error(name);
			return made;
		},
	};
}
const LONG = "长".repeat(150);
const BLOCKS = [
	paragraph("a", LONG),
	paragraph("b", "周五之前交"),
	paragraph("c", LONG),
];

it("puts a sticker beside words where nothing is, and says so", async () => {
	const { run, now } = open(BLOCKS);
	const made = await run("add_sticker", {
		sticker: "s",
		width: 8,
		near: { block: "b", text: "交" },
	});
	expect(made.wrong).toBeUndefined();
	expect(now().map(({ type }) => type)).toEqual([
		"paragraph",
		"sticker",
		"paragraph",
		"paragraph",
	]);
	const { x, y, place } = now()[1].props as Record<string, number>;
	expect(place).toBe("free");
	// Right of the word, which ends at 10, and on a phone at 20.
	expect(x).toBeGreaterThan(0.239);
	expect(x).toBeLessThan(0.27);
	expect(Math.abs(y - 0.02)).toBeLessThan(0.02);
	const { page, note } = JSON.parse(made.text);
	expect(page[now()[1].id]).toMatch(/^right of .*; nothing is covered$/);
	expect(note).toContain("no need");
});

it("tells what is covered, here and on a phone, for one that cannot look", async () => {
	const { run, now } = open([
		paragraph("a", LONG),
		paragraph("b", "字".repeat(30)),
		paragraph("c", LONG),
	]);
	const made = await run("add_sticker", {
		sticker: "s",
		near: { block: "b" },
		width: 8,
	});
	const id = now().find(({ type }) => type === "sticker")?.id ?? "";
	// Found for both widths.
	expect(JSON.parse(made.text).page[id]).toMatch(
		/^right of .*; nothing is covered$/,
	);
	const move = async (x: number, y: number) =>
		JSON.parse(
			(await run("format_blocks", { edits: [{ blocks: [id], x, y }] })).text,
		);
	// On a phone the same line goes on there.
	const { page, note } = await move(70, 2);
	expect(page[id].covers).toBeUndefined();
	expect(page[id].on_a_phone.covers[0].block).toBe("b");
	expect(note).toContain("elsewhere");
	expect((await move(20, 10)).page[id].covers[0].block).toBe("c");
});

it("moves one that is there, not into another one that comes with it", async () => {
	const sticker = (id: string): DocBlock => ({
		id,
		type: "sticker",
		props: { src: "/s.svg", name: "", width: 0.1, ratio: 2, place: "line" },
	});
	const { run, now } = open([sticker("s1"), sticker("s2"), ...BLOCKS]);
	const made = await run("format_blocks", {
		edits: [
			{ blocks: ["s1"], near: { block: "b" } },
			{ blocks: ["s2"], near: { block: "b" }, rotate: 10 },
		],
	});
	expect(made.wrong).toBeUndefined();
	const ids = now().map(({ id }) => id);
	expect(ids.indexOf("s1")).toBe(
		ids.indexOf("b") - (ids[ids.indexOf("b") - 1] === "s1" ? 1 : 2),
	);
	const [one, two] = ["s1", "s2"].map(
		(id) => now().find((it) => it.id === id)?.props as Record<string, number>,
	);
	expect(
		Math.abs(one.x - two.x) > 0.099 || Math.abs(one.y - two.y) >= 0.05,
	).toBe(true);
	expect(two.rotate).toBe(10);
	const { page } = JSON.parse(made.text);
	// Both leave their lines, and where they are is still known.
	for (const id of ["s1", "s2"])
		expect(page[id]).toMatch(
			/“周五之前交”, x \d+–\d+ of 100; nothing is covered$/,
		);
});

it("goes to an edge of the page, or a corner of it", async () => {
	const { run, now } = open([
		paragraph("a", "标题"),
		paragraph("b", "一行字"),
		paragraph("c", "最后"),
	]);
	const add = (more: object) =>
		run("add_sticker", { sticker: "s", width: 12, ...more });
	const placed = () =>
		now().find(({ type }) => type === "sticker")?.props as Record<
			string,
			number
		>;
	const { text } = await add({ near: { page: true }, side: "top right" });
	expect(text).toContain("on the page, top right");
	expect(placed().x).toBeCloseTo(0.985 - 0.06, 2);
	expect(now()[1].type).toBe("sticker");
	// Moved with nothing but a side: as high as it is, at the left.
	const { id } = now()[1];
	await run("format_blocks", { edits: [{ blocks: [id], side: "center" }] });
	expect(placed().x).toBeCloseTo(0.5, 1);
	// On a line of its own a side is how it is aligned.
	await run("format_blocks", {
		edits: [{ blocks: [id], place: "line" }],
	});
	expect(placed().align).toBe("center");
	await run("format_blocks", { edits: [{ blocks: [id], side: "left" }] });
	expect(placed()).toMatchObject({ place: "line" });
	expect(placed().align).toBeUndefined();
	const wrong = await run("format_blocks", {
		edits: [{ blocks: [id], side: "above" }],
	});
	expect(wrong.text).toContain("`left`, `center` or `right`");
});

it("puts a sticker beside another one that lies over the text", async () => {
	const { run, now } = open([paragraph("a", "标题"), paragraph("b", "一行字")]);
	const add = (near: object, side: string) =>
		run("add_sticker", { sticker: "s", width: 8, near, side });
	await add({ page: true }, "center");
	const one = now().find(({ type }) => type === "sticker");
	const { text, wrong } = await add({ block: one?.id }, "right");
	expect(wrong, text).toBeUndefined();
	const two = now().find(
		({ id, type }) => type === "sticker" && id !== one?.id,
	);
	expect(Number(two?.props.x) - Number(one?.props.x)).toBeGreaterThan(0.07);
});

it("says which cell that is, for one that counted a row wrong", async () => {
	const words = ["日期", "事情", "周六", "爬山", "周日", ""];
	const table = paragraph("t", words.join(""));
	const { run } = open([table], {
		measure: async ({ blocks }) => {
			let at = 0;
			const cells = words.map((word, i) => {
				const [row, col] = [Math.floor(i / 2), i % 2];
				const from = at;
				at += word.length;
				const box = { x: col * 50, y: row * 20, w: 50, h: 20 };
				return { row, col, rows: 1, cols: 1, box, from, to: at };
			});
			const letters = cells.flatMap(({ box, from, to }) =>
				Array.from({ length: to - from }, (_, i) => ({
					x: box.x + 1 + i * 3,
					y: box.y + 8,
					w: 3,
					h: 4,
				})),
			);
			const box = { x: 0, y: 0, w: 100, h: 60 };
			let down = 0;
			return new PageLayout(
				laidOut(blocks, false).blocks.map((placed) => {
					if (placed.id === "t") {
						down = 62 - placed.end;
						return { ...placed, box, end: 62, letters, cells };
					}
					return {
						...placed,
						line: placed.line + down,
						box: { ...placed.box, y: placed.box.y + down },
						solids: placed.solids.map((it) => ({ ...it, y: it.y + down })),
					};
				}),
				700,
			);
		},
	});
	const put = async (cell: string) =>
		(await run("add_sticker", { sticker: "s", near: { block: "t", cell } }))
			.text;
	const wrong = await put("B2");
	expect(wrong).toContain(
		"in the cell B2 (row “周六”, column “事情”, “爬山” is written there)",
	);
	expect(wrong).toContain("If not, move it");
	expect(await put("B3")).toContain("B3 (row “周日”, column “事情”, empty)");
});

it("goes beside a heading that is in the corner of the page, and says so", async () => {
	const { run, now } = open([
		paragraph("a", "一个标题"),
		...Array.from({ length: 90 }, (_, i) => paragraph(`p${i}`, LONG)),
		{
			id: "s",
			type: "sticker",
			props: {
				src: "/s.svg",
				name: "钢笔",
				ratio: 2,
				width: 0.08,
				place: "free",
				x: 0.8,
				y: 0.02,
			},
		},
	]);
	const props = () =>
		now().find(({ id }) => id === "s")?.props as Record<string, number>;
	const move = async (more: object) =>
		(await run("format_blocks", { edits: [{ blocks: ["s"], ...more }] })).text;
	// The corner alone is that of the page, not of the height it is at.
	const text = await move({ side: "top left" });
	expect(text).toContain(
		"“一个标题” is in the top left corner of the page, so it was put right of that",
	);
	expect(text).toContain("in one sentence where it is and why");
	expect(text).not.toContain("NOT `");
	expect(text).not.toContain("covers");
	expect(now().findIndex(({ id }) => id === "s")).toBeLessThan(2);
	// The heading ends at 8, and at 16 on a phone.
	expect(props().x).toBeGreaterThan(0.2);
	expect(props().x).toBeLessThan(0.3);
	await move({ side: "bottom right" });
	expect(now().findIndex(({ id }) => id === "s")).toBeGreaterThan(85);
	// With anything else that was said as well.
	expect(
		await move({ near: { block: "p40", page: true }, side: "top left" }),
	).toContain("“一个标题” is in the top left corner");
	// Where the corner is free it is simply there.
	expect(await move({ side: "top right" })).toContain("on the page, top right");
});

it("needs no mark for a corner of the page, also not one whose words are gone", async () => {
	const gone = {
		id: "m",
		no: 1,
		by: "me",
		at: 1,
		parts: [
			{
				kind: "text",
				block: "a",
				from: 0,
				to: 0,
				quote: "钢笔",
				around: ["", ""],
				lost: true,
			},
		],
	};
	const { run } = open([paragraph("a", "标题"), paragraph("b", "一行字")], {
		marks: () => [gone] as never,
	});
	const add = (near: object, side?: string) =>
		run("add_sticker", { sticker: "s", near, ...(side && { side }) });
	const corner = await add({ mark: 1, page: true }, "top left");
	expect(corner.wrong).toBeUndefined();
	expect(corner.text).toContain("corner of the page");
	expect((await add({}, "top left")).text).toContain("corner of the page");
	const lost = await add({ mark: 1 });
	expect(lost.wrong).toBe(true);
	expect(lost.text).toContain("not in the note any more");
	expect(lost.text).toContain('{"page":true}');
});

it("tells when there is no room where it was asked for", async () => {
	const { run } = open(BLOCKS);
	const { text } = await run("add_sticker", {
		sticker: "s",
		width: 20,
		near: { block: "b" },
		side: "left",
	});
	expect(text).toContain("NOT `left` as asked");
});

it("makes one that is there smaller, rather than put it lines away", async () => {
	const cat = {
		id: "s",
		type: "sticker",
		props: { src: "/s.svg", name: "小猫", ratio: 2, width: 0.2 },
	};
	const { run, now } = open([
		paragraph("a", LONG),
		paragraph("b", "标题"),
		paragraph("c", LONG),
		paragraph("d", ""),
		cat,
	]);
	const { text } = await run("format_blocks", {
		edits: [{ blocks: ["s"], near: { block: "b" }, side: "right" }],
	});
	expect(text).toContain("right of “标题”");
	expect(text).toContain(
		"made smaller to fit, from 20 to 15 wide: tell the user",
	);
	const moved = now().find(({ id }) => id === "s")?.props;
	expect(moved?.width as number).toBeLessThan(0.2);
});

it("does not count the line that a sticker leaves as room", async () => {
	const cat = {
		id: "s",
		type: "sticker",
		props: { src: "/s.svg", name: "小猫", ratio: 2, width: 0.1 },
	};
	const seen: string[][] = [];
	const { run } = open([paragraph("a", "标题"), cat, paragraph("b", LONG)], {
		measure: async ({ blocks }) => {
			seen.push(blocks.map(({ id }) => id));
			return laidOut(blocks, false);
		},
	});
	await run("format_blocks", {
		edits: [{ blocks: ["s"], near: { block: "a" }, side: "right" }],
	});
	expect(seen[0]).toEqual(["a", "b"]);
});

it("says what is wrong with a place", async () => {
	const { run, now } = open([paragraph("a", "周五和周五"), ...BLOCKS.slice(1)]);
	const add = (more: object) => run("add_sticker", { sticker: "s", ...more });
	expect((await add({ near: { block: "a", text: "周五" } })).text).toContain(
		"nth",
	);
	expect((await add({ near: { block: "b", text: "周六" } })).text).toContain(
		"not in b",
	);
	expect((await add({ near: { block: "zz" } })).text).toContain("no block zz");
	expect((await add({ near: { block: "b" }, x: 3 })).text).toContain(
		"leave `x`",
	);
	expect((await add({ near: { block: "b" }, after: "a" })).text).toContain(
		"leave `after`",
	);
	expect((await add({ side: "left" })).text).toContain("what `side` is of");
	expect(
		(
			await run("format_blocks", {
				edits: [{ blocks: ["b"], near: { block: "a" } }],
			})
		).text,
	).toContain("Only stickers");
	expect(now()).toHaveLength(3);
});

it("tells the page in words, and offers nothing of it where nobody can measure", async () => {
	const { run, asked } = open(BLOCKS);
	const { text } = await run("look_at_page", {
		blocks: ["b"],
		phone: true,
		why: undefined,
	});
	expect(text).toContain("is not a parameter");
	const tool = open(BLOCKS);
	const made = await tool.tools
		.find(({ name }) => name === "look_at_page")
		?.run({ blocks: ["b"], phone: true }, new AbortController().signal);
	expect(made?.text).toContain("[b] paragraph, x 0–20");
	expect(tool.asked).toEqual([350]);
	expect(asked).toEqual([]);
	const without = open(BLOCKS, { measure: undefined }).tools;
	expect(without.map(({ name }) => name)).not.toContain("look_at_page");
	expect(JSON.stringify(without)).not.toContain("Beside which words");
});

it("lets a plugin draw beside words, each thing a proposal of its own", async () => {
	const tool: PageTool = {
		name: "put_marks",
		title: "x",
		about: "x",
		said: "x.did",
		fields: { at: { type: "string" } },
		around: ({ at }) => [String(at)],
		run({ at }, page, mine) {
			if (mine.length)
				return { changed: [{ block: mine[0].id, props: null, parts: [] }] };
			const box = page.place({ w: 6, h: 4 }, { block: String(at) });
			if (typeof box === "string") return box;
			const y = box.y - page.line(String(at));
			return {
				added: [{ beside: String(at), props: { x: box.x, y }, parts: ["p"] }],
			};
		},
	};
	registerSchema({
		type: "marks",
		floats: () => true,
		defaults: () => ({}),
		toMarkdown: () => "",
		toHtml: () => "",
		pageTools: [tool],
	} as unknown as BlockSchema);
	const { run, now, tools } = open(BLOCKS);
	expect(tools.find(({ name }) => name === "put_marks")?.does).toBe("writes");
	const made = await run("put_marks", { at: "b" });
	expect(made.wrong).toBeUndefined();
	expect(made.said).toMatchObject({ key: "x.did" });
	expect(now().map(({ type }) => type)).toEqual([
		"paragraph",
		"marks",
		"paragraph",
		"paragraph",
	]);
	expect(JSON.parse(made.text).page).toHaveProperty("p");
	expect((await run("put_marks", { at: "b" })).wrong).toBeUndefined();
	expect(now()).toHaveLength(3);
	expect((await run("put_marks", { at: "zz" })).text).toContain("no block zz");
	const without = open(BLOCKS, { measure: undefined }).tools;
	expect(without.map(({ name }) => name)).not.toContain("put_marks");
});

it("finds the words of a mark, and those of a block that was mistaken", async () => {
	const mark = (no: number, part: object) => ({
		id: `m${no}`,
		no,
		parts: [part],
	});
	const marks = [
		// The second of two.
		mark(1, { kind: "text", block: "b", from: 6, to: 8, quote: "周五" }),
		mark(2, { kind: "block", block: "c", quote: "" }),
		mark(3, {
			kind: "text",
			block: "b",
			from: 0,
			to: 2,
			quote: "",
			lost: true,
		}),
	];
	const texts = [
		paragraph("a", LONG),
		paragraph("b", "周五之前，周五之后"),
		paragraph("c", "去博物馆"),
	];
	texts[1].content = [{ text: "周五之前，，周五之后" }];
	const add = async (near: object) => {
		const page = open(texts, {
			marks: () => marks,
		} as unknown as Partial<Desk>);
		const made = await page.run("add_sticker", {
			sticker: "s",
			width: 8,
			near,
		});
		const at = page.now().findIndex(({ type }) => type === "sticker");
		return {
			...made,
			before: page.now()[at + 1]?.id,
			x: page.now()[at]?.props.x,
		};
	};
	const second = await add({ mark: 1 });
	expect(second.wrong).toBeUndefined();
	expect(Number(second.x)).toBeGreaterThan(0.15);
	expect((await add({ mark: 2, text: "博物馆" })).wrong).toBeUndefined();
	expect((await add({ block: "b", text: "博物馆" })).wrong).toBeUndefined();
	expect((await add({ mark: 2, text: "公园" })).text).toContain(
		"not at mark 2",
	);
	expect((await add({ mark: 3 })).text).toContain("not in the note any more");
	expect((await add({ mark: 9 })).text).toContain("no mark 9");
	expect((await add({ mark: 1, block: "b" })).text).toContain("not both");
	expect((await add({})).text).toContain("`mark`");
});
