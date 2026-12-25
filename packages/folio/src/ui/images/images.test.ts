import { describe, expect, it } from "vitest";
import {
	areaOfRatio,
	dragArea,
	flipArea,
	type Pose,
	posed,
	poseMatrix,
	turnAreaLeft,
	turnLeft,
	UPRIGHT,
} from "./crop";
import { extensionOf } from "./picture";
import { percentOf } from "./resize";
import { elastic, fitted, settled, tapZoom, WHOLE, zoomAt } from "./view";

const bounds = { width: 200, height: 100 };
const whole = { x: 0, y: 0, ...bounds };

describe("the crop frame", () => {
	it("keeps the corner across, inside the picture", () => {
		expect(dragArea(whole, "nw", 50, 20, bounds)).toEqual({
			x: 50,
			y: 20,
			width: 150,
			height: 80,
		});
		expect(dragArea(whole, "se", 50, 20, bounds)).toEqual(whole);
		expect(dragArea(whole, "nw", 500, 500, bounds)).toEqual({
			x: 188,
			y: 88,
			width: 12,
			height: 12,
		});
	});

	it("moves one side only", () => {
		expect(dragArea(whole, "e", -40, -40, bounds)).toEqual({
			...whole,
			width: 160,
		});
		expect(dragArea(whole, "n", 40, 40, bounds)).toEqual({
			x: 0,
			y: 40,
			width: 200,
			height: 60,
		});
	});

	it("keeps the proportions, and the size as it moves", () => {
		const square = { x: 0, y: 0, width: 40, height: 40 };
		expect(dragArea(square, "se", 30, 5, bounds, 1)).toEqual({
			...square,
			width: 70,
			height: 70,
		});
		// No higher than the picture.
		expect(dragArea(square, "se", 150, 0, bounds, 1)).toMatchObject({
			width: 100,
			height: 100,
		});
		expect(dragArea(square, null, 500, -5, bounds)).toEqual({
			...square,
			x: 160,
		});
	});

	it("takes the largest area of a ratio, however often it is chosen", () => {
		const square = areaOfRatio(whole, 1, bounds);
		expect(square).toEqual({ x: 50, y: 0, width: 100, height: 100 });
		expect(areaOfRatio(square, 16 / 9, bounds)).toMatchObject({
			width: 178,
			height: 100,
		});
		const wide = areaOfRatio(square, 4 / 3, bounds);
		expect(areaOfRatio(wide, 1, bounds)).toMatchObject({
			width: 100,
			height: 100,
		});
	});
});

describe("turning and mirroring", () => {
	/** Where a dot of the picture is seen in this pose. */
	const seen = (x: number, y: number, pose: Pose) => {
		const [a, b, c, d, e, f] = poseMatrix(bounds, pose);
		return [a * x + c * y + e, b * x + d * y + f].map((n) => n + 0);
	};

	it("draws every pose inside its bounds, with the right corner first", () => {
		// The top left corner of the picture goes down on the left first.
		let pose = UPRIGHT;
		const corners = [];
		for (let i = 0; i < 4; i++) {
			corners.push(seen(0, 0, pose));
			pose = turnLeft(pose);
		}
		expect(corners).toEqual([
			[0, 0],
			[0, 200],
			[200, 100],
			[100, 0],
		]);
		expect(pose).toEqual(UPRIGHT);
		expect(seen(0, 0, { turns: 0, flip: true })).toEqual([200, 0]);
	});

	it("turns what is seen, also when it is mirrored", () => {
		for (const flip of [false, true])
			for (const turns of [0, 1, 2, 3] as const) {
				const pose = { turns, flip };
				const next = turnLeft(pose);
				const [x, y] = seen(30, 10, pose);
				expect(seen(30, 10, next)).toEqual([y, posed(bounds, pose).width - x]);
			}
	});

	it("takes the crop along", () => {
		const area = { x: 10, y: 20, width: 50, height: 30 };
		expect(turnAreaLeft(area, bounds)).toEqual({
			x: 20,
			y: 140,
			width: 30,
			height: 50,
		});
		expect(flipArea(flipArea(area, bounds), bounds)).toEqual(area);
	});
});

describe("the viewer", () => {
	const screen = { width: 400, height: 800 };

	it("fits a picture, and leaves a small one as it is", () => {
		expect(fitted({ width: 1600, height: 800 }, screen)).toEqual({
			width: 400,
			height: 200,
		});
		expect(fitted({ width: 40, height: 30 }, screen)).toEqual({
			width: 40,
			height: 30,
		});
	});

	it("makes a long screenshot as wide as the screen with a double tap", () => {
		const shown = fitted({ width: 800, height: 8000 }, screen);
		expect(tapZoom(shown, screen, 100)).toBe(5);
	});

	it("keeps what is under the fingers there, and no gap beside it", () => {
		const view = zoomAt(WHOLE, { x: 100, y: 0 }, 2);
		expect(view).toEqual({ zoom: 2, x: -100, y: 0 });
		const shown = { width: 400, height: 200 };
		expect(settled({ zoom: 2, x: -900, y: 50 }, shown, screen, 4)).toEqual({
			zoom: 2,
			x: -200,
			y: 0,
		});
		expect(settled({ zoom: 0.7, x: 5, y: 5 }, shown, screen, 4)).toEqual(WHOLE);
	});

	it("follows a third of the way past the end", () => {
		expect(elastic(50, 100)).toBe(50);
		expect(elastic(-130, 100)).toBe(-110);
	});
});

it("an image stops at quarters, and does not get too small to hold", () => {
	expect(percentOf(205, 400)).toBe(50);
	expect(percentOf(240, 400)).toBe(60);
	expect(percentOf(1000, 400)).toBe(100);
	expect(percentOf(3, 400)).toBe(20);
	expect(percentOf(3, 60)).toBe(100);
});

it("names a file after what is in it", () => {
	expect(extensionOf("image/jpeg")).toBe("jpg");
	expect(extensionOf("image/svg+xml")).toBe("svg");
	expect(extensionOf("")).toBe("png");
});
