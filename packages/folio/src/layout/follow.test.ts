import { expect, it } from "vitest";
import type { Move } from "./follow";
import { type Box, PageLayout, type PlacedBlock } from "./map";
import { LayoutWords } from "./words";

/** Each letter is 16 wide and each line 20 high. */
function page(width: number, ...texts: string[]) {
	const unit = width / 100;
	const across = Math.floor(width / 16);
	let y = 0;
	const blocks = texts.map((text, n): PlacedBlock => {
		const letters = [...text].map((_, i) => ({
			x: ((i % across) * 16) / unit,
			y: (y + Math.floor(i / across) * 20) / unit,
			w: 16 / unit,
			h: 20 / unit,
		}));
		const h = Math.ceil(text.length / across) * 20;
		const at = { line: y / unit, end: (y + h) / unit };
		const box = { x: 0, y: y / unit, w: 100, h: h / unit };
		y += h + 10;
		return {
			id: `b${n}`,
			type: "paragraph",
			floats: false,
			...at,
			box,
			text,
			letters,
			solids: [],
			parts: [],
		};
	});
	return new PageLayout(blocks, width);
}
const words = (layout: PageLayout, index = 0) =>
	new LayoutWords(layout, index, layout.blocks[index]?.line ?? 0);
const moved = (box: Box, { sx, sy, dx, dy }: Move) => ({
	x: Math.round(box.x * sx + dx),
	y: Math.round(box.y * sy + dy),
	w: Math.round(box.w * sx),
	h: Math.round(box.h * sy),
});
const A = "甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥金木水火土";

it("keeps a circle around its words, where the lines are shorter", () => {
	const wide = words(page(480, A));
	// Around 午未申: letters 16 to 18, on the first line.
	const circle = { x: 250, y: -4, w: 60, h: 28 };
	const at = wide.at(circle, true);
	expect(at).toMatchObject({ at: 16, text: "午未申", over: true });
	expect(wide.follow(at, circle)).toEqual([{ sx: 1, sy: 1, dx: 0, dy: 0 }]);
	// Ten on a line: they begin the second one's seventh.
	const [move, ...rest] = words(page(160, A)).follow(at, circle);
	expect(rest).toEqual([]);
	expect(moved(circle, move)).toEqual({ x: 90, y: 16, w: 60, h: 28 });
});

it("goes on with the words where their line ends", () => {
	const wide = words(page(480, A));
	const under = { x: 112, y: 19, w: 96, h: 3 };
	const at = wide.at(under, true);
	expect(at).toMatchObject({ at: 7, text: "辛壬癸子丑寅" });
	const [first, second] = words(page(160, A)).follow(at, under);
	expect(first).toMatchObject({ to: 160, dx: 0, dy: 0 });
	expect(second).toMatchObject({ from: 160, dx: -160, dy: 20 });
});

it("stays with the words when others are written before them", () => {
	const at = words(page(480, A)).at({ x: 254, y: -4, w: 52, h: 28 }, true);
	const [move] = words(page(480, `新的字${A}`)).follow(at, {
		x: 254,
		y: -4,
		w: 52,
		h: 28,
	});
	expect(move).toMatchObject({ dx: 48, dy: 0 });
	// Other words of the same block are no reason to lose them; themselves are.
	const other = words(page(480, "完全不同的一句话"));
	expect(other.rows(at)).toEqual([]);
});

it("keeps what is beside words beside them, on the page, and smaller", () => {
	const wide = words(page(480, A, "买牛奶", A), 1);
	const note = { x: 70, y: -10, w: 80, h: 40 };
	const at = wide.at(note);
	expect(at).toMatchObject({ at: 0, text: "买牛奶" });
	expect(at.over).toBeUndefined();
	const narrow = words(page(160, A, "买牛奶", A), 1);
	const [move] = narrow.follow(at, note);
	const now = moved(note, move);
	// Not a third of it, as the page is: one has to read it.
	expect(now.w).toBe(56);
	expect(now.x).toBeGreaterThanOrEqual(48);
	expect(now.x + now.w).toBeLessThanOrEqual(160);
	expect(Math.abs(now.y + now.h / 2 - 10)).toBeLessThan(2);
});

it("finds words before its line as well, and counts no spaces", () => {
	const layout = page(480, "一 二 三四", "五六七八");
	const after = words(layout, 1);
	const at = after.at({ x: 60, y: -34, w: 40, h: 28 }, true);
	expect(at).toMatchObject({ at: -2, text: "三四" });
	expect(after.follow(at, { x: 60, y: -34, w: 40, h: 28 })[0].dx).toBe(0);
});

it("knows a paragraph by its first words and its length", () => {
	const all = { x: -6, y: -4, w: 492, h: 68 };
	const long = A.repeat(3);
	const at = words(page(480, long)).at(all, true);
	expect(at).toMatchObject({ at: 0, length: 81, rows: 3, over: true });
	const [move, ...rest] = words(page(160, long)).follow(at, all);
	expect(rest).toEqual([]);
	const now = moved(all, move);
	expect(now.w).toBeLessThan(170);
	expect(now.h).toBeGreaterThan(170);
});
