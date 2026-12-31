import { beforeAll, expect, it } from "vitest";
import {
	parseMarkdown,
	plainTextOf,
	registerSchema,
	serializeMarkdown,
} from "../../../folio/src/core";
import { renderToHtml } from "../../../folio/src/render-server";
import type {
	BoardElement,
	InkElement,
	LineElement,
	LineEnd,
	StickyElement,
} from "../core/model";
import { packPoints } from "../core/points";
import { standInUrl } from "../core/standin";
import { pageInk } from "../page";
import { pageInkReader } from "../reader";
import { type InkProps, inkSchema, layersOf, packItem, readInk } from "./data";
import type { EditorBlock, Move, OpenedPage, PageWords } from "./editor";
import { layInk } from "./lay";
import { Sheets } from "./sheets";

const stroke = (id: string, more: Partial<InkElement> = {}): InkElement => ({
	type: "ink",
	id,
	x: 10,
	y: 4,
	w: 40,
	h: 20,
	tool: "pen",
	color: "auto",
	size: 24,
	nw: 320,
	nh: 160,
	points: packPoints([
		{ x: 0, y: 0, p: 0.5 },
		{ x: 160, y: 160, p: 0.5 },
		{ x: 320, y: 0, p: 0.5 },
	]),
	...more,
});
const props = (...elements: BoardElement[]): InkProps => ({
	width: 736,
	elements: elements.map((el) => packItem(el)),
});
const note = (
	id: string,
	more: Partial<StickyElement> = {},
): StickyElement => ({
	type: "sticky",
	id,
	x: 100,
	y: 0,
	w: 120,
	h: 120,
	text: "买牛奶",
	fontSize: 18,
	fill: "#fff3a6",
	...more,
});
const line = (id: string, a: LineEnd, b: LineEnd): LineElement => ({
	type: "line",
	id,
	a,
	b,
	route: "straight",
	color: "auto",
	strokeWidth: 2.5,
	arrowEnd: true,
});

beforeAll(() => registerSchema(pageInkReader.blocks[0].schema));

it("keeps every stroke in Markdown, and leaves out what goes without saying", () => {
	const all = [
		stroke("a"),
		stroke("b", { tool: "marker", color: "#ffcc00" }),
		stroke("c", { w: 80, h: 40 }),
	];
	const block = { id: "i", type: "ink", props: props(...all) };
	expect(block.props.elements[0]).not.toHaveProperty("tool");
	expect(block.props.elements[0]).not.toHaveProperty("color");
	expect(block.props.elements[0]).not.toHaveProperty("nw");
	const text = serializeMarkdown([block as never]);
	// One line in the source, however much was drawn.
	expect(text.trim().split("\n")).toHaveLength(3);
	const [again] = parseMarkdown(text);
	expect(again.type).toBe("ink");
	expect(readInk(again.props).elements).toEqual(all);
	expect(serializeMarkdown([again])).toBe(text);
	expect(plainTextOf(again)).toBe("");
});

it("shows what can be read, and nothing of the rest", () => {
	const good = packItem(stroke("a"));
	const ink = readInk({
		width: "x",
		elements: [good, null, 3, {}, { ...good }, { id: "b", points: "!" }],
	});
	// The second has the name of the first: one of them is shown.
	expect(ink.elements.map(({ id }) => id)).toEqual(["a"]);
	expect(ink.width).toBe(736);
	for (const elements of [undefined, null, "x", {}])
		expect(readInk({ elements } as never).elements).toEqual([]);
	// What the first drafts wrote.
	expect(readInk({ strokes: [good] }).elements).toHaveLength(1);
});

it("is the same without a page, takes no room, and escapes what it is given", () => {
	const evil = { ...packItem(stroke("a")), color: '"><script>' };
	const html = inkSchema.toHtml({
		props: {
			width: 736,
			elements: [evil, packItem(stroke("m", { tool: "marker" }))],
		},
	});
	expect(html).not.toContain("<script");
	expect(html).toMatch(/^<div class="floats" data-block="ink"[^>]*height:0/);
	// Markers are first, and multiply with the text.
	expect(html.match(/<svg/g)).toHaveLength(2);
	expect(html.indexOf("multiply")).toBeLessThan(html.lastIndexOf("<svg"));
	const page = renderToHtml({
		blocks: [
			{ id: "p", type: "paragraph", props: {}, content: [{ text: "Hi" }] },
			{ id: "i", type: "ink", props: props(stroke("a")) },
		] as never,
	}).html;
	expect(page).toContain('data-block="ink"');
	expect(page).toContain("currentColor");
});

/* ------------------------------- the page ------------------------------- */

const box = (top: number, left = 0, width = 736, height = 0) => ({
	top,
	left,
	width,
	height,
	bottom: top + height,
	right: left + width,
});

/** A page with blocks every 100 pixels from 0 on, and ink at given lines. */
function sheets(
	blocks: EditorBlock[],
	lines: Record<string, number> = {},
	words = (_at: { index: number; line: number }): PageWords => ({
		width: 736,
		at: () => ({ width: 736 }),
		follow: () => [{ sx: 1, sy: 1, dx: 0, dy: 0 }],
	}),
) {
	Object.assign(globalThis, {
		getComputedStyle: () => ({ fontSize: "16px" }),
	});
	const text = {
		getBoundingClientRect: () => box(0),
		querySelector: () => null,
		querySelectorAll: () =>
			Object.entries(lines).map(([blockId, top]) => ({
				closest: () => ({ dataset: { blockId } }),
				getBoundingClientRect: () => box(top),
			})),
	};
	const page = {
		editor: { getBlocks: () => blocks },
		zoom: 1,
		text,
		floatAt: (y: number) => {
			const n = Math.floor(y / 100);
			return { index: n, line: n * 100 };
		},
		words,
	};
	return new Sheets(
		page as unknown as OpenedPage,
		{ getBoundingClientRect: () => box(0) } as unknown as HTMLElement,
	);
}
const paragraphs = (count: number): EditorBlock[] =>
	Array.from({ length: count }, (_, i) => ({
		id: `p${i}`,
		type: "paragraph",
		props: {},
	}));

const inkIn = (blocks: EditorBlock[]) =>
	blocks.filter(({ type }) => type === "ink");
const found = (blocks: EditorBlock[]) =>
	inkIn(blocks).map((block) =>
		readInk(block.props).elements.map((el) => [
			el.id,
			el.type === "line" ? el.a.y : el.y,
		]),
	);
/** Blocks with ink before the second of them, at 100. */
const withInk = (count: number, ...elements: BoardElement[]) => {
	const blocks = paragraphs(count);
	blocks.splice(1, 0, { id: "i", type: "ink", props: props(...elements) });
	return blocks;
};

it("keeps a stroke at the block it is over", () => {
	const page = sheets(paragraphs(5));
	const out = page.with([...page.read(), stroke("a", { y: 230 })]);
	expect(out.findIndex(({ type }) => type === "ink")).toBe(2);
	expect(out).toHaveLength(6);
	expect(readInk(out[2].props).elements[0]).toMatchObject({ x: 10, y: 30 });
});

it("puts what is near together, and not what is far", () => {
	const add = (el: BoardElement) => {
		const page = sheets(withInk(9, stroke("a")), { i: 100 });
		return found(page.with([...page.read(), el]));
	};
	expect(add(stroke("b", { y: 140 }))).toEqual([
		[
			["a", 4],
			["b", 40],
		],
	]);
	expect(add(stroke("b", { y: 400 }))).toHaveLength(2);
	// Near, but it would be higher than a screen of a phone: its own.
	expect(add(stroke("b", { y: 130, h: 600 }))).toHaveLength(2);
});

it("takes away a block with its last stroke, and moves strokes to where they are put", () => {
	const blocks = withInk(9, stroke("a"), stroke("b"));
	const page = () => sheets(blocks, { i: 100 });
	const one = page();
	expect(found(one.with(one.read().slice(1)))).toEqual([[["b", 4]]]);
	const none = page();
	none.read();
	expect(none.with([])).toEqual(paragraphs(9));
	// Both are taken far down: the block they were in goes.
	const both = page();
	const all = both.read().map((el, i) => ({ ...el, y: 610 + i * 10 }));
	const moved = both.with(all as BoardElement[]);
	expect(found(moved)).toEqual([
		[
			["a", 10],
			["b", 20],
		],
	]);
	expect(moved).toHaveLength(10);
});

it("moves strokes that are far from each other to a block each", () => {
	const page = sheets(paragraphs(20));
	const out = page.with([
		...page.read(),
		stroke("a", { y: 1210 }),
		stroke("b", { y: 110 }),
	]);
	const at = out.flatMap(({ type }, i) => (type === "ink" ? [i] : []));
	expect(at).toEqual([1, 13]);
	expect(readInk(out[1].props).elements[0].id).toBe("b");
});

it("changes a color where the stroke is, and nothing else in the document", () => {
	const blocks = withInk(2, stroke("a"), stroke("b"));
	const page = sheets(blocks, { i: 100 });
	const next = page
		.read()
		.map((el) => (el.id === "b" ? { ...el, color: "#ff3b30" as const } : el));
	const out = page.with(next as BoardElement[]);
	const [a, b] = (out[1].props as InkProps).elements;
	expect(a).toBe((blocks[1].props as InkProps).elements[0]);
	expect(b).toEqual({
		...(blocks[1].props as InkProps).elements[1],
		color: "#ff3b30",
	});
	expect(out[0]).toBe(blocks[0]);
	// Nothing was changed: nothing is written.
	const same = sheets(blocks, { i: 100 });
	expect(same.with(same.read())).toEqual(blocks);
});

/* ------------------------- notes, lines, pictures ------------------------ */

it("keeps notes, shapes, lines and pictures, and what they say can be found", () => {
	const all: BoardElement[] = [
		note("n"),
		{
			...note("s"),
			type: "shape",
			kind: "ellipse",
			stroke: "auto",
			strokeWidth: 2,
			text: "圈",
		},
		line("l", { x: 0, y: 0, to: "n", side: 3 }, { x: 90, y: 60 }),
		{
			type: "image",
			id: "p",
			x: 0,
			y: 200,
			w: 80,
			h: 60,
			src: "https://e.com/a.png",
			alt: "猫",
		},
	] as BoardElement[];
	const block = { id: "i", type: "ink", props: props(...all) };
	const [again] = parseMarkdown(serializeMarkdown([block as never]));
	expect(readInk(again.props).elements).toEqual(all);
	expect(plainTextOf(again)).toBe("买牛奶\n圈");
	const html = inkSchema.toHtml(block);
	expect(html).toContain("买牛奶");
	expect(html).toContain('href="https://e.com/a.png"');
	expect(html).toContain('role="img"');
});

it("has markers under the pens, and over the note they are drawn on", () => {
	const marker = (id: string) => stroke(id, { tool: "marker" });
	const layers = (...elements: BoardElement[]) =>
		layersOf(elements).map((l) => [l.marker, l.elements.map(({ id }) => id)]);
	expect(layers(stroke("a"), marker("m"))).toEqual([
		[true, ["m"]],
		[false, ["a"]],
	]);
	expect(layers(marker("m"), note("n"), marker("o"), stroke("a"))).toEqual([
		[true, ["m"]],
		[false, ["n"]],
		[true, ["o"]],
		[false, ["a"]],
	]);
});

it("keeps what is on a note in the block of the note, over it", () => {
	const page = sheets(withInk(20, note("n", { h: 600 })), { i: 100 });
	const out = page.with([...page.read(), stroke("a", { x: 120, y: 650 })]);
	// Higher than strokes alone would be, for one has to be over the other.
	expect(found(out)).toEqual([
		[
			["n", 0],
			["a", 550],
		],
	]);
	const back = sheets(out, { i: 100 });
	const [n, a] = back.read();
	const under = back.with([a, n]);
	expect(found(under)[0].map(([id]) => id)).toEqual(["a", "n"]);
});

it("keeps a line with what it is attached to, however far", () => {
	const page = sheets(paragraphs(30));
	const out = page.with([
		note("n", { y: 110 }),
		note("o", { y: 2110 }),
		line(
			"l",
			{ x: 0, y: 0, to: "n", side: 2 },
			{ x: 0, y: 0, to: "o", side: 0 },
		),
	]);
	expect(inkIn(out)).toHaveLength(1);
	const [, , l] = readInk(inkIn(out)[0].props).elements;
	expect(l).toMatchObject({ a: { to: "n" }, b: { to: "o" } });
	// Its ends are written down as well, where they are.
	expect((l as LineElement).b.y - (l as LineElement).a.y).toBeGreaterThan(1800);
});

it("tells the elements of a block from those of its copy", () => {
	const blocks = withInk(
		9,
		note("n"),
		line("l", { x: 0, y: 0, to: "n", side: 0 }, { x: 0, y: 90 }),
	);
	blocks.splice(6, 0, { ...blocks[1], id: "j" });
	const page = sheets(blocks, { i: 100, j: 500 });
	const all = page.read();
	expect(new Set(all.map(({ id }) => id)).size).toBe(4);
	expect(all[3]).toMatchObject({ a: { to: all[2].id } });
	// The copy goes, and the first one stays as it is.
	const out = page.with(all.slice(0, 2));
	expect(inkIn(out)).toEqual([blocks[1]]);
	// The note of the copy gets another color, in the copy.
	const other = sheets(blocks, { i: 100, j: 500 });
	const next = other.read();
	next[2] = { ...next[2], fill: "#c9e7ff" } as BoardElement;
	const [first, second] = inkIn(other.with(next));
	expect(first).toBe(blocks[1]);
	expect(readInk(second.props).elements[0]).toMatchObject({
		id: "n",
		fill: "#c9e7ff",
	});
});

it("says what pictures it has, and takes another address for one", () => {
	const src = "data:image/png;base64,AAAA";
	const picture = (id: string, src: string) =>
		({ type: "image", id, x: 0, y: 0, w: 10, h: 10, src }) as BoardElement;
	const waits = standInUrl("data:image/png;base64,BBBB", "x1");
	const block = {
		props: props(picture("a", src), stroke("b"), picture("c", waits)),
	};
	expect(inkSchema.pictures.of(block)).toEqual([src]);
	expect(inkSchema.pictures.swap(block, "https://e.com/x.png", "y")).toBeNull();
	const next = inkSchema.pictures.swap(block, waits, "https://e.com/c.png");
	expect(next?.elements[0]).toBe(block.props.elements[0]);
	expect(inkSchema.pictures.of({ props: { ...block.props, ...next } })).toEqual(
		[src, "https://e.com/c.png"],
	);
});

/* ------------------------------- at words ------------------------------- */

const still: Move = { sx: 1, sy: 1, dx: 0, dy: 0 };
const flat = (id: string) =>
	stroke(id, {
		h: 2,
		nh: 16,
		points: packPoints([
			{ x: 0, y: 0, p: 0.5 },
			{ x: 160, y: 16, p: 0.5 },
			{ x: 320, y: 0, p: 0.5 },
		]),
	});
const AT = { width: 736, at: 3, text: "买牛奶", box: [10, 0, 40, 20] } as const;
/** A page whose words are elsewhere now. */
const elsewhere = (...moves: Move[]): PageWords => ({
	width: 360,
	at: () => ({ ...AT, width: 360 }),
	follow: (at) => (at.text ? moves : [{ ...still, sx: 0.5, sy: 0.5 }]),
});
const inkAt = (...elements: BoardElement[]) =>
	readInk({
		width: 736,
		elements: elements.map((el) => packItem(el, { ...AT, over: true })),
	});

it("reads at which words something is, and nothing that is not that", () => {
	const at = (value: unknown) =>
		readInk({ elements: [{ ...packItem(stroke("a")), at: value }] }).at.get(
			"a",
		);
	expect(at(AT)).toEqual(AT);
	expect(at({ ...AT, over: "yes", box: [1, 2, 0, 4] })).toEqual({ width: 736 });
	for (const bad of ["x", 3, null, { width: -1 }, [AT, null]])
		expect(at(bad)).toBeUndefined();
	const block = {
		id: "i",
		type: "ink",
		props: { width: 736, elements: [packItem(stroke("a"), AT)] },
	};
	const [again] = parseMarkdown(serializeMarkdown([block as never]));
	expect(readInk(again.props).at.get("a")).toEqual(AT);
});

it("cuts a line of the pen where the line of the text ends", () => {
	const laid = layInk(
		inkAt(flat("a"), flat("b")),
		elsewhere({ ...still, to: 30 }, { ...still, dx: -30, dy: 20, from: 30 }),
	);
	const a = laid.pieces.get("a") as InkElement[];
	expect(a.map(({ id, x, w }) => [id, x, w])).toEqual([
		["a", 10, 20],
		["a~1", 0, 20],
	]);
	expect(a[1].y).toBe(a[0].y + 20);
	// The same ones again: nothing is drawn anew.
	expect(laid.elements).toHaveLength(4);
	const back = layInk(inkAt(flat("a")), elsewhere(still));
	expect(back.elements[0]).toMatchObject({ x: 10, w: 40 });
});

it("makes a frame of a shape larger, for all of its words", () => {
	const shape = {
		...note("s", { x: 10, y: 0, w: 40, h: 20 }),
		type: "shape",
		kind: "rounded",
		fill: "none",
		stroke: "auto",
		strokeWidth: 2,
		text: "",
	} as BoardElement;
	const { elements } = layInk(
		inkAt(shape),
		elsewhere({ ...still, to: 30 }, { ...still, dx: -30, dy: 20, from: 30 }),
	);
	expect(elements).toHaveLength(1);
	expect(elements[0]).toMatchObject({ x: 0, y: 0, w: 30, h: 40 });
});

it("takes away all of a line that is in pieces here, and moves all of it", () => {
	const words = () =>
		elsewhere({ ...still, to: 30 }, { ...still, dx: -30, dy: 20, from: 30 });
	const blocks = paragraphs(3);
	blocks.splice(1, 0, {
		id: "i",
		type: "ink",
		props: {
			width: 736,
			elements: [flat("a"), stroke("b")].map((el) =>
				packItem(el, el.id === "a" ? { ...AT, over: true } : { width: 736 }),
			),
		},
	});
	const page = () => sheets(blocks, { i: 100 }, words);
	const one = page();
	const all = one.read();
	expect(all.map(({ id }) => id)).toEqual(["a", "a~1", "b"]);
	expect(all[1].type === "ink" && all[1].y).toBe(124);
	expect(found(one.with(all.filter(({ id }) => id !== "a~1")))).toEqual([
		[["b", 4]],
	]);
	// Another color: it stays one, as it was drawn.
	const red = page();
	const next = red
		.read()
		.map((el) => (el.id === "a~1" ? { ...el, color: "#ff3b30" as const } : el));
	const [item] = (inkIn(red.with(next as BoardElement[]))[0].props as InkProps)
		.elements;
	expect(item).toEqual({
		...(blocks[1].props as InkProps).elements[0],
		color: "#ff3b30",
	});
	// Dragged, it is two from then on, each at the words it is at now.
	const far = page();
	const down = far.read().map((el) => (el.id === "a" ? { ...el, y: 210 } : el));
	const out = inkIn(far.with(down as BoardElement[])).flatMap(
		(block) => (block.props as InkProps).elements,
	);
	expect(out.map(({ id }) => id).sort()).toEqual(["a", "a~1", "b"]);
	for (const each of out)
		if (each.id !== "b") expect(each.at).toMatchObject({ width: 360 });
});

/* ------------------------------ the plugin ------------------------------ */

it("can be put elsewhere, or have no shortcut", () => {
	const usual = pageInk();
	expect(Object.keys(usual.keys)).toEqual(["Mod-Shift-d"]);
	expect(usual.messages.zh.pageInk.draw).toBe("在文字上画");
	expect(usual.buttons[0].in.keyboard).toMatchObject({
		after: "todo",
		contexts: ["rest", "text"],
	});
	const own = pageInk({ shortcut: false, toolbar: false, keyboard: false });
	expect(own.keys).toEqual({});
	expect(own.buttons[0].in).toEqual({ toolbar: false, keyboard: false });
});
