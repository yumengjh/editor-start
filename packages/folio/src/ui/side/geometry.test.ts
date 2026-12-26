import { describe, expect, test } from "vitest";
import { canDock, dockedWidth, inside, resized } from "./geometry";

const room = { left: 12, top: 12, right: 1000, bottom: 800 };

describe("the panel beside the document", () => {
	test("docked: the text keeps 440", () => {
		expect(canDock(739)).toBe(false);
		expect(canDock(740)).toBe(true);
		expect(dockedWidth(360, 1200)).toBe(360);
		expect(dockedWidth(100, 1200)).toBe(300);
		expect(dockedWidth(900, 1200)).toBe(640);
		expect(dockedWidth(600, 900)).toBe(460);
	});

	test("floating: moved back into the window, smaller where it has to be", () => {
		const box = { left: 900, top: 700, width: 360, height: 560 };
		expect(inside(box, room)).toEqual({
			left: 640,
			top: 240,
			width: 360,
			height: 560,
		});
		expect(inside(box, { ...room, right: 212, bottom: 212 })).toEqual({
			left: 12,
			top: 12,
			width: 200,
			height: 200,
		});
	});

	test("resized: the other sides stay, no smaller than it may be", () => {
		const box = { left: 100, top: 100, width: 400, height: 400 };
		expect(resized(box, "w", 500, 0, room)).toEqual({
			...box,
			left: 200,
			width: 300,
		});
		expect(resized(box, "nw", -500, -500, room)).toEqual({
			left: 12,
			top: 12,
			width: 488,
			height: 488,
		});
		expect(resized(box, "se", 2000, -2000, room)).toEqual({
			...box,
			width: 900,
			height: 280,
		});
		expect(resized(box, "e", 10, 99, room)).toEqual({ ...box, width: 410 });
	});
});
