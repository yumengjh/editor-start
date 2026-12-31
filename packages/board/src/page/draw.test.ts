import { expect, it } from "vitest";
import {
	type Box,
	LayoutWords,
	PageLayout,
	type PlacedBlock,
	type ToolPage,
} from "../../../folio/src/edit";
import { lineShape, sampleLine } from "../core/geometry";
import type { LineElement, StickyElement } from "../core/model";
import { type InkProps, inkSaid, readInk } from "./data";
import { drawTools } from "./draw";

const [draw, change] = drawTools("pageInk");
const WIDTH = 500;

/** Lines 5 high, 10 apart; a letter is 2 wide. Below them what is drawn. */
function pageOf(texts: Record<string, string>, ink?: InkProps): ToolPage {
	const blocks: PlacedBlock[] = Object.entries(texts).map(([id, text], i) => ({
		id,
		type: "paragraph",
		floats: false,
		box: { x: 0, y: i * 10, w: 100, h: 5 },
		line: i * 10,
		end: i * 10 + 10,
		text,
		letters: [...text].map((_, at) => ({ x: at * 2, y: i * 10, w: 2, h: 5 })),
		solids: [],
		parts: [],
	}));
	if (ink)
		blocks.unshift({
			id: "ink",
			type: "ink",
			floats: true,
			box: { x: 0, y: 0, w: 100, h: 0 },
			line: 0,
			end: 0,
			text: "",
			letters: [],
			solids: [],
			parts: readInk(ink).elements.flatMap((el) =>
				el.type === "line"
					? []
					: [
							{
								id: el.id,
								box: { x: el.x / 5, y: el.y / 5, w: el.w / 5, h: el.h / 5 },
							},
						],
			),
		});
	const layout = new PageLayout(blocks, WIDTH);
	return {
		layout,
		width: WIDTH,
		line: (id) => layout.get(id)?.line ?? 0,
		at: (y) => layout.at(y),
		words(kept, near) {
			const at = layout.blocks.findIndex(({ id }) => id === kept);
			const words = new LayoutWords(layout, at, layout.blocks[at].line);
			if (!("block" in near)) return { width: WIDTH };
			const found = layout.find(near);
			return typeof found === "string"
				? { width: WIDTH }
				: words.of(found.block, found.from, found.to);
		},
		place(size, near, more) {
			if (!("block" in near))
				return layout.fit(
					size,
					{ block: "", lines: [near], box: near, from: 0, to: 0 },
					more,
				);
			const found = layout.find(near);
			return typeof found === "string" ? found : layout.fit(size, found, more);
		},
	};
}
const TEXTS = { a: "Friday is the day", b: "Buy milk", c: "Then sleep" };

const drawn = (items: object[], page = pageOf(TEXTS)) => {
	const made = draw.run({ items }, page, []);
	if (typeof made === "string") throw new Error(made);
	return (made.added ?? []).map((it) => ({
		...it,
		els: readInk(it.props).elements,
	}));
};
const wrongOf = (items: object[]) =>
	draw.run({ items }, pageOf(TEXTS), []) as string;

it("puts a note beside words, in a drawing of its own", () => {
	const [one, two] = drawn([
		{ what: "note", text: "Ask Li", near: { block: "a", text: "Friday" } },
		{ what: "text", text: "2 l", near: { block: "b" }, color: "red" },
	]);
	expect([one.beside, two.beside]).toEqual(["a", "b"]);
	const [note] = one.els as StickyElement[];
	expect(note).toMatchObject({ type: "sticky", text: "Ask Li" });
	expect(one.parts).toEqual([note.id]);
	expect(note.x).toBeGreaterThanOrEqual(0);
	expect(note.x + note.w).toBeLessThanOrEqual(WIDTH);
	expect(two.els[0]).toMatchObject({ type: "text", textColor: "#ff3b30" });
	// Neither lies on the other: they are kept at lines 10 apart.
	const box = two.els[0] as unknown as Box;
	const apart =
		box.x >= note.x + note.w ||
		box.x + box.w <= note.x ||
		box.y + 50 >= note.y + note.h ||
		box.y + 50 + box.h <= note.y;
	expect(apart).toBe(true);
});

it("makes a note as high as its words", () => {
	const words = "a long story ".repeat(20);
	const [[short], [long]] = ["x", words].map(
		(text) => drawn([{ what: "note", text, near: { block: "a" } }])[0].els,
	) as StickyElement[][];
	expect(long.h).toBeGreaterThan(short.h * 1.5);
});

it("draws an arrow between a note and words, joined to the note", () => {
	const all = drawn([
		{ what: "note", name: "n", text: "Ask", near: { block: "b" } },
		{ what: "arrow", from: { item: "n" }, to: { block: "c", text: "sleep" } },
	]);
	expect(all).toHaveLength(1);
	const [note, arrow] = all[0].els as [StickyElement, LineElement];
	expect(arrow).toMatchObject({ type: "line", arrowEnd: true });
	expect(arrow.a.to).toBe(note.id);
	expect(arrow.b.to).toBeUndefined();
	// At the edge of "sleep": 10–20 wide, 10 below the line it is kept at.
	const { b } = lineShape(arrow, () => note);
	expect(b.x).toBeGreaterThan(45);
	expect(b.x).toBeLessThan(105);
	expect(b.y).toBeGreaterThan(45);
	expect(b.y).toBeLessThan(80);
});

it("joins two words where nothing else is drawn", () => {
	const [one] = drawn([
		{ what: "line", from: { block: "a" }, to: { block: "c" } },
	]);
	expect(one.beside).toBe("a");
	expect(one.els).toHaveLength(1);
	expect(one.els[0]).not.toHaveProperty("arrowEnd");
});

it("draws paths with a pen", () => {
	const [{ els }] = drawn([
		{
			what: "doodle",
			plain: true,
			svg: '<path d="M20 20 Q50 80 80 20"/><path d="M50 0 L50 20"/>',
			near: { block: "a" },
			width: 20,
			color: "blue",
		},
	]);
	expect(els.map(({ type }) => type)).toEqual(["ink", "ink"]);
	const boxes = els as unknown as (Box & { color: string })[];
	expect(boxes[0].w).toBeCloseTo(100, 0);
	expect(boxes[0].color).toBe("#007aff");
	expect(boxes[1].y).toBeLessThan(boxes[0].y);
});

it("says what has to be put right", () => {
	const near = { block: "a" };
	expect(wrongOf([{ what: "note", near }])).toContain("needs its `text`");
	expect(wrongOf([{ what: "note", text: "x" }])).toContain("`near`");
	expect(
		wrongOf([{ what: "note", text: "x", near: { block: "a", text: "Sun" } }]),
	).toContain("not in a");
	expect(wrongOf([{ what: "arrow", from: near }])).toContain("`from`");
	expect(wrongOf([{ what: "arrow", from: near, to: { item: "n" } }])).toContain(
		"called n",
	);
	expect(
		wrongOf([{ what: "doodle", near, svg: '<path d="hello"/>' }]),
	).toContain("cannot be read");
});

it("changes one thing and leaves the others as they are", () => {
	const [{ props }] = drawn([
		{ what: "note", name: "n", text: "Ask", near: { block: "b" } },
		{ what: "arrow", from: { item: "n" }, to: { block: "c", text: "sleep" } },
	]);
	const mine = [{ id: "ink", props }];
	const [note, arrow] = props.elements;
	const run = (edit: object) => {
		const edits = [{ item: note.id, ...edit }];
		return change.run({ edits }, pageOf(TEXTS, props), mine);
	};
	const after = (edit: object) => {
		const made = run(edit);
		if (typeof made === "string") throw new Error(made);
		return made.changed?.[0].props?.elements ?? [];
	};
	const said = after({ text: "Ask Li", color: "green" });
	expect(said[0]).toMatchObject({ text: "Ask Li", fill: "#c5eeb0" });
	expect(said[1]).toBe(arrow);
	const put = after({ near: { block: "a" }, side: "right" })[0] as Box;
	expect(put.x).toBeGreaterThan(17 * 2 * 5);
	// The arrow stays where it was.
	const [left] = after({ remove: true }) as LineElement[];
	expect(left.a.to).toBeUndefined();
	expect(left.a.x).toBeGreaterThan(0);
	const all = [note, arrow].map(({ id }) => ({ item: id, remove: true }));
	expect(change.run({ edits: all }, pageOf(TEXTS, props), mine)).toMatchObject({
		changed: [{ block: "ink", props: null }],
	});
	// Only a side: of the page, as high as it was; and a little further.
	const aside = after({ side: "right" })[0] as Box;
	const was = note as unknown as Box;
	expect(aside.x + aside.w).toBeCloseTo(0.985 * WIDTH, 0);
	expect(Math.abs(aside.y - was.y)).toBeLessThan(0.1 * WIDTH);
	const further = after({ move: { x: 10, y: 2 } })[0] as Box;
	expect(further.x - was.x).toBeCloseTo(0.1 * WIDTH, 0);
	expect(further.w).toBeCloseTo(was.w, 0);
	expect(run({ move: { x: 1 }, side: "left" })).toContain("Say `move`, or");
	// By the name it was given, as well.
	const named = change.run(
		{ edits: [{ item: "n", color: "blue" }] },
		pageOf(TEXTS, props),
		mine,
	);
	expect(named).toMatchObject({ changed: [{ parts: [note.id] }] });
	expect(
		change.run({ edits: [{ item: "zz" }] }, pageOf(TEXTS, props), mine),
	).toContain(`[${note.id}] note (yellow): Ask`);
});

it("takes a small drawing as one, and says what it is of", () => {
	const [{ props, parts }] = drawn([
		{
			what: "doodle",
			plain: true,
			text: "a cat",
			svg: '<g fill="none" stroke="#123456"><path d="M0 0 L50 50"/><path d="M50 0 L0 50"/></g>',
			near: { block: "c" },
			width: 10,
		},
	]);
	expect(parts).toEqual([]);
	expect(inkSaid(props)[0]).toEqual({ text: "a small drawing of: a cat" });
	const made = change.run(
		{
			edits: [{ item: "ink", near: { block: "a" }, width: 20, color: "red" }],
		},
		pageOf(TEXTS, props),
		[{ id: "ink", props }],
	);
	if (typeof made === "string") throw new Error(made);
	const [changed] = made.changed ?? [];
	// It goes to where it belongs now, to stay with that.
	expect(changed.beside).not.toBe("c");
	const els = changed.props?.elements as unknown as (Box & {
		color: string;
	})[];
	expect(els.map(({ w }) => Math.round(w))).toEqual([100, 100]);
	expect(els.every(({ color }) => color === "#ff3b30")).toBe(true);
});

it("comes to words from where no others are", () => {
	// Right of "milk", to the first word of the line below: not across "milk".
	const all = drawn([
		{ what: "note", name: "n", text: "x", near: { block: "b" }, side: "right" },
		{ what: "arrow", from: { item: "n" }, to: { block: "c", text: "Then" } },
	]);
	const [note, arrow] = all[0].els as [StickyElement, LineElement];
	expect(arrow.b.to).toBeUndefined();
	const points = sampleLine(lineShape(arrow, () => note)).slice(16);
	// The line "Buy milk" is 25 high, kept 0 or 10 rows of 5 from the top.
	const top = all[0].beside === "c" ? -50 : 0;
	const isOver = points.some(
		({ x, y }) => x < 80 && y > top + 2 && y < top + 23,
	);
	expect(isOver).toBe(false);
});

it("keeps everything at its words, and each end of an arrow at its own", () => {
	const all = drawn([
		{ what: "note", name: "n", text: "x", near: { block: "b", text: "milk" } },
		{ what: "arrow", from: { item: "n" }, to: { block: "c", text: "sleep" } },
	]);
	expect(all).toHaveLength(1);
	const { at } = readInk(all[0].props);
	const [note, arrow] = all[0].els;
	expect(at.get(note.id)).toMatchObject({ text: "milk", width: WIDTH });
	expect(at.get(arrow.id)).toMatchObject([null, { text: "sleep" }]);
});

it("keeps a picture together, with its colors, and draws it anew in its place", () => {
	const [{ props, els }] = drawn([
		{
			what: "doodle",
			plain: true,
			text: "a flower",
			svg: "<circle cx='50' cy='50' r='40' fill='pink'/><circle cx='50' cy='50' r='10' fill='gold' stroke='#aa7700'/>",
			near: { block: "c" },
			// Too small to be seen: it is made larger.
			width: 2,
		},
	]);
	const all = els as unknown as (Box & Record<string, string>)[];
	expect(all.map(({ color, fill }) => [color, fill])).toEqual([
		["none", "#ff2d55"],
		["#aa7700", "#ffd700"],
	]);
	expect(all[0].w).toBeCloseTo(40, 0);
	expect(all[0].group).toBeTruthy();
	expect(all[1].group).toBe(all[0].group);
	const made = change.run(
		{
			edits: [
				{
					item: "ink",
					plain: true,
					svg: "<rect width='9' height='9' fill='red'/>",
				},
			],
		},
		pageOf(TEXTS, props),
		[{ id: "ink", props }],
	);
	if (typeof made === "string") throw new Error(made);
	const next = made.changed?.[0].props?.elements as unknown as (Box & {
		fill: string;
		at: object;
	})[];
	expect(next).toHaveLength(1);
	expect(next[0].fill).toBe("#ff3b30");
	expect(next[0].x).toBeCloseTo(all[0].x, 0);
	expect(next[0].at).toEqual((props.elements[0] as { at?: object }).at);
	expect(made.changed?.[0].props?.about).toBe("a flower");
});

it("goes where it is to be from however far away, and measures only there", () => {
	const [made] = drawn([{ what: "note", text: "Ask", near: { block: "a" } }]);
	const mine = [{ id: "d", props: made.props }];
	const around = (edit: object) => change.around({ edits: [edit] }, mine);
	expect(around({ item: "d", near: { block: "far" } })).toEqual(["far"]);
	expect(around({ item: "d", move: { x: 1 } })).toEqual(["d"]);
	// One thing of a drawing stays in that one, which has to be measured too.
	expect(around({ item: made.parts[0], near: { block: "far" } })).toEqual([
		"d",
		"far",
	]);
});

it("knows the only thing that is drawn, whatever its id was copied as", () => {
	const [{ props }] = drawn([
		{ what: "note", text: "Ask", near: { block: "b" } },
	]);
	const mine = [{ id: "ink", props }];
	const run = (edit: object) =>
		change.run({ edits: [edit] }, pageOf(TEXTS, props), mine);
	const edit = { item: "inc", near: { block: "c" } };
	expect(run(edit)).toMatchObject({ changed: [{ block: "ink" }] });
	expect(change.around({ edits: [edit] }, mine)).toEqual(["c"]);
	// But takes nothing away on a guess.
	expect(run({ item: "inc", remove: true })).toContain("nothing drawn with");
});

it("puts something beside what is drawn, also by the id of its block", () => {
	const [{ props }] = drawn([
		{ what: "note", text: "Ask", near: { block: "b" } },
	]);
	const mine = [{ id: "ink", props }];
	const [note] = props.elements as unknown as Box[];
	const made = draw.run(
		{ items: [{ what: "text", text: "2 l", near: { block: "ink" } }] },
		pageOf(TEXTS, props),
		mine,
	);
	if (typeof made === "string") throw new Error(made);
	const [{ beside, props: put }] = made.added ?? [];
	expect(beside).not.toBe("ink");
	const [text] = put.elements as unknown as Box[];
	expect(text.x).toBeGreaterThanOrEqual(note.x + note.w);
});

it("refuses what is too plain, and draws the examples of its skill", async () => {
	const of = (svg: string, more = {}) => [
		{ what: "doodle", svg, near: { block: "a" }, ...more },
	];
	const circles = "<circle r='9' fill='red'/>".repeat(30);
	expect(wrongOf(of(circles))).toContain("30 shapes in 1 tones");
	expect(wrongOf(of(circles))).toContain("fine-drawing");
	expect(drawn(of(circles, { plain: true }))).toHaveLength(1);
	const { body, files } = (await draw.skill?.load()) ?? { body: "", files: [] };
	const svgs = [
		...[...body.matchAll(/```svg\n([\s\S]*?)```/g)].map(([, svg]) => svg),
		...files.map(({ text }) => text),
	];
	expect(svgs).toHaveLength(4);
	for (const svg of svgs) {
		const [{ els }] = drawn(of(svg));
		expect(els.length).toBeGreaterThanOrEqual(40);
		expect(svg.length).toBeLessThan(5000);
	}
	// As much as an assistant is given at once.
	expect(body.length).toBeLessThan(40_000);
});
