import { expect, it } from "vitest";
import {
	type Box,
	type Found,
	PageLayout,
	type PlacedBlock,
	type WHERE,
} from "./map";

/** Every letter is 2 wide and 4 high; so many fit in a line. */
const LETTER = 2;
const LINE = 5;
function page(
	...given: (
		| { id: string; text: string; wide?: number }
		| { id: string; picture: Box }
		| { id: string; over: Box; parts?: { id: string; box: Box }[] }
	)[]
) {
	let y = 0;
	const blocks = given.map((each): PlacedBlock => {
		const base = {
			id: each.id,
			line: y,
			end: y,
			text: "",
			letters: [],
			parts: [],
		};
		if ("over" in each)
			return {
				...base,
				type: "sticker",
				floats: true,
				box: { x: 0, y, w: 100, h: 0 },
				solids: [each.over],
				parts: each.parts ?? [],
			};
		const top = y;
		if ("picture" in each) {
			y += each.picture.h + 2;
			const box = { ...each.picture, y: top };
			return {
				...base,
				type: "image",
				floats: false,
				box,
				solids: [box],
				end: y,
			};
		}
		const { text, wide = 50 } = each;
		const letters = [...text].map((_, i) => ({
			x: (i % wide) * LETTER,
			y: top + Math.floor(i / wide) * LINE,
			w: LETTER,
			h: 4,
		}));
		const h = Math.ceil(text.length / wide) * LINE;
		y += h + 2;
		return {
			...base,
			type: "paragraph",
			floats: false,
			box: { x: 0, y: top, w: 100, h },
			text,
			letters,
			solids: [],
			end: y,
		};
	});
	return new PageLayout(blocks, 700);
}
const at = (layout: PageLayout, block: string, text?: string) => {
	const found = layout.find({ block, text });
	if (typeof found === "string") throw new Error(found);
	return found as Found;
};
const LONG = "x".repeat(150);

it("finds words, also over two lines, and says which are meant", () => {
	const layout = page({ id: "a", text: `${"x".repeat(48)}Friday and Friday` });
	expect(at(layout, "a", "Friday and").lines).toHaveLength(2);
	expect(layout.find({ block: "a", text: "Friday" })).toMatch(/2 times.*nth/);
	expect(layout.find({ block: "a", text: "Friday", nth: 2 })).toMatchObject({
		lines: [{ x: 18, y: 5, w: 12, h: 4 }],
	});
	expect(layout.find({ block: "a", text: "Friday", nth: 3 })).toMatch(/only 2/);
	expect(at(layout, "a", "**and**").box).toMatchObject({ x: 10, w: 6 });
	expect(layout.find({ block: "a", text: "Monday" })).toMatch(/not in a/);
	expect(layout.find({ block: "b" })).toMatch(/no block b/);
});

it("goes beside short text, in line with it", () => {
	const layout = page(
		{ id: "a", text: LONG },
		{ id: "b", text: "short" },
		{ id: "c", text: LONG },
	);
	const target = at(layout, "b");
	const fit = layout.fit({ w: 12, h: 4 }, target);
	expect(fit).toMatchObject({ x: 11.5, side: "right" });
	expect(Math.abs(fit.y - 17)).toBeLessThan(1);
	expect(layout.covers(fit)).toEqual([]);
	// Nothing is on the left of it: over as little as possible all the same.
	const { side } = layout.fit({ w: 12, h: 4 }, target, { side: "above" });
	expect(side).toBe("above");
});

it("takes the room there is, not the nearest place over words", () => {
	const layout = page(
		{ id: "a", text: LONG },
		{ id: "b", text: "x".repeat(20) },
		{ id: "c", text: "x".repeat(20) },
		{ id: "d", text: LONG },
	);
	// As high as both of the short ones, whose right is free.
	const fit = layout.fit({ w: 20, h: 11 }, at(layout, "b"));
	expect(layout.covers(fit)).toEqual([]);
	expect(fit.x).toBeGreaterThan(40);
	// Another one there: beside or below it, and not on top.
	const other = page(
		{ id: "a", text: LONG },
		{ id: "b", text: "x".repeat(20) },
		{ id: "s", over: { ...fit } },
		{ id: "c", text: "x".repeat(20) },
		{ id: "d", text: LONG },
	);
	const next = other.fit({ w: 20, h: 11 }, at(other, "b"));
	expect(other.covers(next)).toEqual([]);
	// The one that is moved is not in its own way.
	expect(
		other.fit({ w: 20, h: 11 }, at(other, "b"), { except: ["s"] }),
	).toEqual(fit);
});

it("says what is under it", () => {
	const layout = page(
		{ id: "a", text: `Only the words here${"x".repeat(131)}` },
		{ id: "p", picture: { x: 0, y: 0, w: 60, h: 30 } },
		{ id: "s", over: { x: 80, y: 20, w: 10, h: 10 } },
	);
	expect(layout.covers({ x: 9.5, y: 0, w: 8.5, h: 4 })).toEqual([
		{ block: "a", text: "the " },
	]);
	expect(layout.covers({ x: 40, y: 20, w: 42, h: 12 })).toMatchObject([
		{ block: "p" },
	]);
	expect(layout.covers({ x: 78, y: 18, w: 20, h: 20 })).toMatchObject([
		{ block: "s", over: true },
	]);
	expect(layout.isOutside({ x: 95, y: 0, w: 10, h: 1 })).toBe(true);
	// A wall of text, also below: it cannot be helped, and is told.
	const full = page({
		id: "a",
		text: `${"x".repeat(520)}y${"x".repeat(2479)}`,
	});
	const target = at(full, "a", "y");
	expect(full.covers(full.fit({ w: 30, h: 90 }, target)).length).toBe(1);
});

it("tells the page in words, and where a block is kept", () => {
	const layout = page(
		{ id: "a", text: "x".repeat(20) },
		{ id: "p", picture: { x: 0, y: 0, w: 60, h: 30 } },
		{
			id: "i",
			over: { x: 0, y: 0, w: 1, h: 1 },
			parts: [{ id: "n1", box: { x: 64, y: 8, w: 22, h: 22 } }],
		},
		{ id: "b", text: LONG.slice(0, 60) },
	);
	expect(layout.map().split("\n")).toEqual([
		"[a] paragraph, x 0–40, y 0–4, 1 line, free on the right from 40, “xxxxxxxxxxxxxxxxxxxx”",
		"[p] image, x 0–60, y 7–37, free on the right from 60",
		"[i] sticker over the text: [n1] x 64–86, y 8–30",
		`[b] paragraph, x 0–100, y 39–48, 2 lines, its last line free from 20, “${"x".repeat(40)}…”`,
	]);
	expect(layout.keptAt("b", 45, false)).toEqual({ after: false, y: 6 });
	expect(layout.keptAt("a", 3, true)).toEqual({ after: true, y: -4 });
});

it("keeps to the words: not past other lines, in a cell not over its lines", () => {
	const layout = page(
		{ id: "a", text: "x".repeat(50) },
		{ id: "b", text: "x".repeat(8) },
		{ id: "c", text: "x".repeat(8) },
		{ id: "d", text: "x".repeat(50) },
	);
	const b = layout.fit({ w: 10, h: 4 }, at(layout, "b"));
	const c = layout.fit({ w: 10, h: 4 }, at(layout, "c"));
	expect([b.block, c.block]).toEqual(["b", "c"]);
	expect(b.cost).toBeLessThan(3);
	// Too high for the room there: a smaller one stands better.
	const high = layout.fit({ w: 24, h: 24 }, at(layout, "b"));
	expect(high.cost).toBeGreaterThan(b.cost + 11);

	const letters = (x: number) =>
		[0, 1].map((i) => ({ x: x + i * 2, y: 1, w: 2, h: 4 }));
	const table = new PageLayout(
		[
			{
				...layout.blocks[0],
				id: "t",
				type: "table",
				text: "ab\ncd",
				letters: [...letters(1), null, ...letters(51)],
				box: { x: 0, y: 0, w: 100, h: 6 },
				solids: [{ x: 0, y: 0, w: 100, h: 6 }],
				inner: [0, 50, 100].map((x) => ({ x: x - 0.15, y: 0, w: 0.3, h: 6 })),
			},
		],
		736,
	);
	const near = table.find({ block: "t", text: "cd" });
	if (typeof near === "string") throw new Error(near);
	const inCell = table.fit({ w: 10, h: 4 }, near);
	expect(inCell.x).toBeGreaterThan(54);
	expect(table.covers(inCell)).toEqual([]);
});

/** Three columns of words, as wide as the page, with lines around. */
function withTable(before: string, corner: string) {
	const layout = page(
		{ id: "a", text: before },
		{ id: "gap", picture: { x: 0, y: 0, w: 100, h: 18 } },
		{ id: "z", text: "x".repeat(20) },
	);
	const [first, { box }] = layout.blocks;
	const cells = [
		{ text: "ab", x: 1, y: 1 },
		{ text: "cd", x: 34, y: 1 },
		{ text: corner, x: 68, y: 1 },
		{ text: "ef", x: 1, y: 10 },
	];
	const table: PlacedBlock = {
		...first,
		id: "t",
		type: "table",
		text: cells.map(({ text }) => text).join("\n"),
		letters: cells.flatMap(({ text, x, y }, i) => [
			...(i ? [null] : []),
			...[...text].map((_, k) => ({ x: x + k * 2, y: box.y + y, w: 2, h: 4 })),
		]),
		line: box.y,
		end: box.y + 18,
		box: { x: 0, y: box.y, w: 100, h: 18 },
		solids: [{ x: 0, y: box.y, w: 100, h: 18 }],
		inner: [0, 33, 66, 100].map((x) => ({
			x: x - 0.15,
			y: box.y,
			w: 0.3,
			h: 18,
		})),
	};
	return new PageLayout([first, table, layout.blocks[2]], 700);
}

it("goes to the corner that was asked for, not over the words there", () => {
	for (const [before, corner] of [
		["x".repeat(10), "gh"],
		["x".repeat(50), "gh"],
		["x".repeat(10), "x".repeat(16)],
	]) {
		const layout = withTable(before, corner);
		const { box } = at(layout, "t");
		const size = { w: 10, h: 8 };
		const high = layout.fit(size, at(layout, "t"), { side: "top right" });
		expect(high.x + high.w / 2).toBeGreaterThan(80);
		// With a little of the page beside it.
		expect(high.x + high.w).toBeLessThanOrEqual(98.6);
		expect(high.y).toBeLessThan(box.y + 2);
		expect(high.y + high.h).toBeGreaterThan(box.y - 2);
		expect(high.side).toBe("top right");
		expect(layout.covers(high)).toEqual([]);

		const low = layout.fit(size, at(layout, "t"), { side: "bottom left" });
		expect(low.x + low.w / 2).toBeLessThan(20);
		expect(low.y + low.h).toBeGreaterThan(box.y + box.h - 2);
		expect(layout.covers(low)).toEqual([]);
	}
});

it("does not go to the left edge where nothing is better there", () => {
	const layout = withTable("x".repeat(3), "gh");
	const size = { w: 10, h: 4 };
	const above = layout.fit(size, at(layout, "t"), { side: "above" });
	expect(above.side).toBe("above");
	expect(above.x + above.w / 2).toBeGreaterThan(40);
	expect(above.x + above.w / 2).toBeLessThan(60);
	// Nothing goes on the right of what is as wide as the page: at its right end.
	const right = layout.fit(size, at(layout, "t"), { side: "right" });
	expect(right.x).toBeGreaterThan(75);
	expect(layout.covers(right)).toEqual([]);
});

it("lies on the corner of a picture, which is still seen", () => {
	const layout = page(
		{ id: "a", text: "x".repeat(50) },
		{ id: "p", picture: { x: 0, y: 0, w: 60, h: 40 } },
	);
	const fit = layout.fit({ w: 12, h: 12 }, at(layout, "p"), {
		side: "bottom right",
	});
	const { box } = at(layout, "p");
	expect(fit.x + fit.w / 2).toBeCloseTo(60, 0);
	expect(fit.y + fit.h / 2).toBeCloseTo(box.y + box.h, 0);
	expect(layout.covers(fit)).toEqual([]);
});

it("goes into a cell, also an empty one, and says which there are", () => {
	const full = withTable("x".repeat(10), "gh");
	const table = full.blocks[1];
	const cell = (row: number, col: number, from: number, to: number) => ({
		row,
		col,
		rows: 1,
		cols: 1,
		box: { x: col * 33.3, y: table.box.y + row * 9, w: 33.3, h: 9 },
		from,
		to,
	});
	const layout = new PageLayout(
		[
			full.blocks[0],
			{
				...table,
				cells: [
					cell(0, 0, 0, 2),
					cell(0, 1, 3, 5),
					cell(0, 2, 6, 8),
					cell(1, 0, 9, 11),
					cell(1, 1, 0, 0),
					cell(1, 2, 0, 0),
				],
			},
			full.blocks[2],
		],
		700,
	);
	const into = (cell: string, side?: "center" | "right") => {
		const found = layout.find({ block: "t", cell });
		if (typeof found === "string") throw new Error(found);
		return { found, fit: layout.fit({ w: 8, h: 7 }, found, { side }) };
	};
	const { found, fit } = into("C2");
	// With the words of its row, for it has none.
	expect(table.text.slice(found.from, found.to)).toBe("ef");
	expect(fit.x).toBeGreaterThan(66);
	expect(fit.y).toBeGreaterThan(table.box.y + 8);
	expect(fit.y + fit.h).toBeLessThan(table.box.y + 19);
	// Beside the words that are in it.
	const beside = into("A2").fit;
	expect(beside.x).toBeGreaterThan(5);
	expect(beside.x + beside.w).toBeLessThan(33.5);
	expect(layout.covers(beside)).toEqual([]);
	const { fit: mid } = into("B2", "center");
	expect(mid.x + mid.w / 2).toBeCloseTo(50, 0);
	expect(mid.missed).toBeUndefined();
	expect(layout.find({ block: "t", cell: "D9" })).toMatch(/A1:C2.*header/);
	expect(layout.find({ block: "a", cell: "A1" })).toMatch(/no table/);
	expect(layout.find({ block: "t", cell: "A2", text: "zz" })).toMatch(/not in/);
});

it("goes to the edge of the page, not only of the words", () => {
	const layout = page(
		{ id: "a", text: "Title" },
		{ id: "b", text: LONG },
		{ id: "c", text: "short" },
		{ id: "d", text: "x".repeat(50) },
	);
	const on = (block: string, side: (typeof WHERE)[number]) => {
		const found = layout.find({ block, page: true });
		if (typeof found === "string") throw new Error(found);
		return layout.fit({ w: 12, h: 4 }, found, { side });
	};
	const corner = on("a", "top right");
	expect(corner.x + corner.w).toBeCloseTo(98.5, 1);
	expect(corner.y).toBeLessThan(1);
	const right = on("c", "right");
	expect(right.x + right.w).toBeCloseTo(98.5, 1);
	expect(layout.covers(right)).toEqual([]);
	// Words begin at the left edge: it cannot be there.
	expect(on("b", "left").missed).toBe("left");
	const low = on("d", "bottom left");
	expect(low.x).toBeLessThan(3);
	expect(layout.covers(low)).toEqual([]);
});

it("lies in the middle of a picture, and says when a side has no room", () => {
	const layout = page(
		{ id: "a", text: LONG },
		{ id: "p", picture: { x: 0, y: 0, w: 60, h: 40 } },
	);
	const found = at(layout, "p");
	const mid = layout.fit({ w: 12, h: 12 }, found, { side: "center" });
	expect(mid.x + mid.w / 2).toBeCloseTo(30, 0);
	expect(mid.y + mid.h / 2).toBeCloseTo(found.box.y + 20, 0);
	expect(layout.fit({ w: 12, h: 12 }, found, { side: "left" }).missed).toBe(
		"left",
	);
	const there = layout.fit({ w: 12, h: 4 }, found, {
		exact: true,
	});
	expect(there).toMatchObject({ x: 0, y: found.box.y });
});
