import { describe, expect, it } from "vitest";
import {
	cloneElements,
	removeElements,
	reorder,
	resizeTo,
	rotateAbout,
	scaleAbout,
	snapRect,
	translate,
} from "./edit";
import { cornersOf, lineShape, lookupIn } from "./geometry";
import type {
	BoardElement,
	LineElement,
	ShapeElement,
	TextElement,
} from "./model";

const shape = (id: string, x = 0, y = 0, extra = {}): ShapeElement => ({
	id,
	type: "shape",
	kind: "rect",
	x,
	y,
	w: 100,
	h: 60,
	text: "",
	fontSize: 16,
	fill: "none",
	stroke: "auto",
	strokeWidth: 2,
	...extra,
});
const line = (id: string, a: LineElement["a"], b: LineElement["b"]) =>
	({
		id,
		type: "line",
		a,
		b,
		route: "straight",
		color: "auto",
		strokeWidth: 2,
	}) satisfies LineElement;
const linked = line("l", { x: 0, y: 0, to: "a", side: 1 }, { x: 300, y: 30 });

it("moves free line ends and leaves attached ones to their element", () => {
	const moved = translate(linked, 10, 5);
	expect(moved.a).toEqual(linked.a);
	expect(moved.b).toEqual({ x: 310, y: 35 });
});

it("scales and rotates about a point", () => {
	expect(scaleAbout(shape("a", 10, 20), { x: 0, y: 0 }, 2)).toMatchObject({
		x: 20,
		y: 40,
		w: 200,
		h: 120,
		fontSize: 32,
	});
	const turned = rotateAbout(shape("a"), { x: 0, y: 0 }, 90);
	expect(turned.rotation).toBe(90);
	// The centre (50, 30) goes to (-30, 50).
	expect(turned.x).toBeCloseTo(-80);
	expect(turned.y).toBeCloseTo(20);
	expect(rotateAbout(turned, { x: 0, y: 0 }, -90)).not.toHaveProperty(
		"rotation",
	);
	const end = rotateAbout(linked, { x: 0, y: 0 }, 180);
	expect(end.a).toEqual(linked.a);
	expect(end.b.x).toBeCloseTo(-300);
});

describe("resizeTo", () => {
	const options = { min: 10, keepRatio: false };

	it.each([0, 30, 200])("keeps the opposite corner at %i°", (rotation) => {
		const before = shape("a", 40, 50, rotation ? { rotation } : {});
		const fixed = cornersOf(before)[0];
		const after = resizeTo(before, { x: 1, y: 1 }, { x: 260, y: 190 }, options);
		expect(cornersOf(after)[0].x).toBeCloseTo(fixed.x);
		expect(cornersOf(after)[0].y).toBeCloseTo(fixed.y);
		if (rotation !== 200) {
			expect(cornersOf(after)[2].x).toBeCloseTo(260);
			expect(cornersOf(after)[2].y).toBeCloseTo(190);
		}
	});

	it("does not turn inside out, and can keep the proportions", () => {
		const small = resizeTo(
			shape("a"),
			{ x: 1, y: 1 },
			{ x: -500, y: -500 },
			options,
		);
		expect(small).toMatchObject({ x: 0, y: 0, w: 10, h: 10 });
		const even = resizeTo(
			shape("a"),
			{ x: -1, y: -1 },
			{ x: -100, y: 0 },
			{ min: 10, keepRatio: true },
		);
		expect(even).toMatchObject({ x: -100, y: -60, w: 200, h: 120 });
	});

	it("scales the letters of a text by its corners and wraps it by its sides", () => {
		const text: TextElement = {
			id: "t",
			type: "text",
			x: 0,
			y: 0,
			w: 200,
			h: 26,
			text: "a few words that need room",
			fontSize: 20,
		};
		const bigger = resizeTo(
			text,
			{ x: 1, y: 1 },
			{ x: 400, y: 52 },
			{ min: 10, keepRatio: true },
		);
		expect(bigger).toMatchObject({ w: 400, h: 52, fontSize: 40 });
		const narrow = resizeTo(text, { x: 1, y: 0 }, { x: 80, y: 0 }, options);
		expect(narrow).toMatchObject({ w: 80, wrap: true, fontSize: 20, y: 0 });
		expect(narrow.h).toBeGreaterThan(50);
	});
});

it("leaves the ends of a line where they were when its element goes", () => {
	const elements = [shape("a"), linked];
	const [left] = removeElements(elements, new Set(["a"])) as LineElement[];
	expect(left.a).toEqual(lineShape(linked, lookupIn(elements)).a);
	expect(left.a.to).toBeUndefined();
	expect(left.b).toEqual(linked.b);
});

it("copies with new ids, keeping lines on elements copied with them", () => {
	const both = line(
		"both",
		{ x: 0, y: 0, to: "a", side: 1 },
		{ x: 0, y: 0, to: "b", side: 3 },
	);
	const elements: BoardElement[] = [shape("a"), shape("b", 300), both];
	const lookup = lookupIn(elements);
	const [a, b, copy] = cloneElements(elements, lookup) as [
		ShapeElement,
		ShapeElement,
		LineElement,
	];
	expect(new Set([a.id, b.id, copy.id, "a", "b", "both"]).size).toBe(6);
	expect([copy.a.to, copy.b.to]).toEqual([a.id, b.id]);
	const [a2, half] = cloneElements([elements[0], both], lookup) as [
		ShapeElement,
		LineElement,
	];
	expect(half.a.to).toBe(a2.id);
	expect(half.b).toEqual(lineShape(both, lookup).b);
});

it("reorders several elements without changing their own order", () => {
	const elements = ["a", "b", "c", "d"].map((id) => shape(id));
	const order = (ids: string[], how: Parameters<typeof reorder>[2]) =>
		reorder(elements, new Set(ids), how)
			.map((el) => el.id)
			.join("");
	expect(order(["a", "b"], "front")).toBe("cdab");
	expect(order(["c", "d"], "back")).toBe("cdab");
	expect(order(["a", "b"], "forward")).toBe("cabd");
	expect(order(["c", "d"], "backward")).toBe("acdb");
	expect(order(["c", "d"], "forward")).toBe("abcd");
	expect(order(["a"], "backward")).toBe("abcd");
});

it("snaps to near edges and centres and shows where they met", () => {
	const other = { x: 100, y: 0, w: 50, h: 50 };
	const near = snapRect({ x: 97, y: 200, w: 20, h: 20 }, [other], 6);
	expect(near.dx).toBe(3);
	expect(near.dy).toBe(0);
	expect(near.guides).toEqual([{ axis: "x", at: 100, from: 0, to: 220 }]);
	expect(snapRect({ x: 300, y: 300, w: 20, h: 20 }, [other], 6)).toEqual({
		dx: 0,
		dy: 0,
		guides: [],
	});
	const centre = snapRect({ x: 113, y: 14, w: 20, h: 20 }, [other], 6);
	expect([centre.dx, centre.dy]).toEqual([2, 1]);
});
