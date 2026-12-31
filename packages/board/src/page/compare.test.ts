import { expect, it } from "vitest";
import { packPoints } from "../core/points";
import { inkChanges } from "./compare";
import { readInk } from "./data";

const stroke = (id: string, x: number, more: object = {}) => ({
	id,
	size: 32,
	x,
	y: 0,
	w: 20,
	h: 10,
	points: packPoints([
		{ x: 0, y: 0, p: 0.5 },
		{ x: 160, y: 80, p: 0.5 },
	]),
	...more,
});
const ink = (elements: object[], width = 700) => readInk({ width, elements });
const told = (before: object[], now: object[]) =>
	inkChanges(ink(before), ink(now)).frames.map(
		({ state, bounds }) => `${state} ${bounds.x}+${bounds.w}`,
	);

it("frames what is new, changed and gone, and nothing else", () => {
	const kept = stroke("k", 0);
	expect(told([kept], [kept, stroke("n", 300)])).toEqual(["added 300+20"]);
	expect(told([kept, stroke("g", 100)], [kept])).toEqual(["removed 100+20"]);
	expect(
		told([kept, stroke("m", 100)], [kept, stroke("m", 200, { color: "red" })]),
	).toEqual(["was 100+20", "modified 200+20"]);
	expect(
		inkChanges(ink([kept, stroke("g", 9)]), ink([kept])).left.map(
			(el) => el.id,
		),
	).toEqual(["g"]);
});

it("has one frame for the strokes of a word", () => {
	const word = [0, 60, 30, 200].map((x, i) => stroke(`w${i}`, x));
	expect(told([], word)).toEqual(["added 0+80", "added 200+20"]);
});

it("does not take another width of the text for a change", () => {
	const { frames, left } = inkChanges(
		ink([stroke("a", 100), stroke("b", 300)], 700),
		ink(
			[
				stroke("a", 50, { w: 10, h: 5, nw: 160, nh: 80 }),
				stroke("b", 200, { w: 10, h: 5, nw: 160, nh: 80 }),
			],
			350,
		),
	);
	expect(left.map((el) => el.id)).toEqual(["b"]);
	expect(frames.map(({ state }) => state)).toEqual(["was", "modified"]);
});

it("shows all of it where only the order is another", () => {
	const [a, b] = [stroke("a", 0), stroke("b", 30)];
	expect(told([a, b], [b, a])).toEqual(["modified 0+50"]);
});
