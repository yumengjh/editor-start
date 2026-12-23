import { expect, it } from "vitest";
import { type InkPoint, packPoints, thinPoints, unpackPoints } from "./points";

it("round-trips whole coordinates, negative and large ones too", () => {
	const points: InkPoint[] = [
		{ x: 0, y: 0, p: 0.5 },
		{ x: -17, y: 4000, p: 1 },
		{ x: 123456, y: -98765, p: 0 },
		{ x: 123457, y: -98765, p: 0.25 },
	];
	expect(unpackPoints(packPoints(points))).toEqual(points);
	expect(packPoints(points)).toMatch(/^[\w-]+$/);
});

it("does not add up rounding errors along a stroke", () => {
	const points = Array.from({ length: 500 }, (_, i) => ({
		x: i * 1.4,
		y: i * -0.6,
		p: 0.5,
	}));
	unpackPoints(packPoints(points)).forEach((p, i) => {
		expect(Math.abs(p.x - points[i].x)).toBeLessThanOrEqual(0.5);
		expect(Math.abs(p.y - points[i].y)).toBeLessThanOrEqual(0.5);
	});
});

it("survives text that is not a stroke", () => {
	expect(unpackPoints("")).toEqual([]);
	expect(unpackPoints('"><script>')).toEqual([]);
	// Cut off in the middle of a point, and a number that never ends.
	const packed = packPoints([
		{ x: 5, y: 5, p: 0.5 },
		{ x: 9000, y: 9000, p: 0.5 },
	]);
	expect(unpackPoints(packed.slice(0, -2))).toHaveLength(1);
	expect(unpackPoints("_".repeat(100))).toEqual([]);
});

it("thins straight parts, but keeps corners, ends and turns back", () => {
	const line = (from: number, to: number, y = 0) =>
		Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => ({
			x: from + Math.sign(to - from) * i,
			y,
			p: 0.5,
		}));
	const straight = thinPoints(line(0, 100), 0.2, 20);
	expect(straight.length).toBeLessThan(10);
	expect(straight[0].x).toBe(0);
	expect(straight.at(-1)?.x).toBe(100);
	for (let i = 1; i < straight.length; i++)
		expect(straight[i].x - straight[i - 1].x).toBeLessThanOrEqual(20);

	const corner = thinPoints(
		[
			...line(0, 10),
			...Array.from({ length: 10 }, (_, i) => ({ x: 10, y: i + 1, p: 0.5 })),
		],
		0.2,
		100,
	);
	expect(corner).toContainEqual({ x: 10, y: 0, p: 0.5 });

	const back = thinPoints([...line(0, 10), ...line(9, 4)], 0.2, 100);
	expect(back).toContainEqual({ x: 10, y: 0, p: 0.5 });
});
