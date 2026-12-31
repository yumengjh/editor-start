import { expect, it } from "vitest";
import { pathPoints } from "./path";

const ends = (d: string) =>
	pathPoints(d)?.map((points) =>
		[points[0], points[points.length - 1]].map(({ x, y }) => [
			Math.round(x * 10) / 10 + 0,
			Math.round(y * 10) / 10 + 0,
		]),
	);

it("follows every command, also from where it is", () => {
	expect(ends("M10 10 L20 10 30,20")).toEqual([
		[
			[10, 10],
			[30, 20],
		],
	]);
	expect(ends("m10 10h5v5l-2-2zM1 1l2 2")).toEqual([
		[
			[10, 10],
			[10, 10],
		],
		[
			[1, 1],
			[3, 3],
		],
	]);
	expect(ends("M0 0C0 10 10 10 10 0S20-10 20 0q5 5 10 0t10 0")?.[0][1]).toEqual(
		[40, 0],
	);
	// Flags without anything between them.
	expect(ends("M0 0a5 5 0 0110 0")?.[0][1]).toEqual([10, 0]);
});

it("goes round an arc", () => {
	const [points] = pathPoints("M0 0A10 10 0 0 1 20 0") ?? [];
	expect(Math.min(...points.map(({ y }) => y))).toBeCloseTo(-10, 1);
	const [below] = pathPoints("M0 0A10 10 0 0 0 20 0") ?? [];
	expect(Math.max(...below.map(({ y }) => y))).toBeCloseTo(10, 1);
});

it("knows what is no path", () => {
	for (const no of ["", "L1 1", "M1", "M1 1 X2", "a cat", "M1 1 L2"])
		expect(pathPoints(no)).toBeUndefined();
});
