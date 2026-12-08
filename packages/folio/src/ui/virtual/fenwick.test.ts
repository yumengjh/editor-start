import { describe, expect, it } from "vitest";
import { FenwickHeights } from "./fenwick";

function randomFrom(seed: number) {
	let state = seed;
	return (limit: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor((state / 2 ** 32) * limit);
	};
}

describe("FenwickHeights", () => {
	it("clamps offsets and skips collapsed items at boundaries", () => {
		const heights = new FenwickHeights([0, 10, 0, 15, 0]);
		expect(heights.offsetOf(-4)).toBe(0);
		expect(heights.offsetOf(50)).toBe(25);
		expect(heights.heightOf(7)).toBe(0);
		const offsets = [-1, 0, 9.99, 10, 24.99, 25, 50];
		expect(offsets.map((y) => heights.indexAtOffset(y))).toEqual([
			0, 1, 1, 3, 3, 4, 4,
		]);
		expect(new FenwickHeights().indexAtOffset(0)).toBe(-1);
		expect(FenwickHeights.filled(3, 0).indexAtOffset(0)).toBe(2);
	});

	it("round-trips fractional prefix boundaries", () => {
		const heights = new FenwickHeights([
			0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8,
		]);
		for (let i = 0; i < heights.size; i++) {
			expect(heights.indexAtOffset(heights.offsetOf(i))).toBe(i);
		}
		heights.set(4, 0.19);
		for (let i = 0; i < heights.size; i++) {
			expect(heights.indexAtOffset(heights.offsetOf(i))).toBe(i);
		}
	});

	it("sanitizes heights and leaves the index intact after empty edits", () => {
		const heights = new FenwickHeights([NaN, -1, Infinity, 2]);
		heights.set(1, 3.5);
		heights.set(3, -Infinity);
		heights.insert(2, Float64Array.of(-1, 4));
		heights.insert(2, []);
		heights.remove(0, NaN);
		heights.remove(0, -5);
		expect(heights.toArray()).toEqual([0, 3.5, 0, 4, 0, 0]);
		expect(heights.totalHeight()).toBe(7.5);
		expect(() => heights.set(heights.size, 10)).toThrow(RangeError);
		expect(() => heights.insert(0.5, [10])).toThrow(RangeError);
		expect(() => heights.remove(-1, 5)).toThrow(RangeError);
		heights.remove(0, 100);
		expect(heights.size).toBe(0);
		expect(heights.totalHeight()).toBe(0);
		heights.insert(0, [7]);
		expect(heights.totalHeight()).toBe(7);
	});

	for (const seed of [1, 8437, 0x9e3779b9]) {
		it(`matches a plain array through 2,000 edits with seed ${seed}`, () => {
			const random = randomFrom(seed);
			const heights = FenwickHeights.filled(30, 1.5);
			const values = Array<number>(30).fill(1.5);
			for (let step = 0; step < 2000; step++) {
				const action = random(3);
				if (values.length === 0 || action === 0) {
					const index = random(values.length + 1);
					const added = Array.from(
						{ length: 1 + random(8) },
						() => random(128) / 4,
					);
					values.splice(index, 0, ...added);
					heights.insert(index, added);
				} else if (action === 1) {
					const index = random(values.length);
					const height = random(128) / 4;
					values[index] = height;
					heights.set(index, height);
				} else {
					const index = random(values.length + 1);
					const count = random(10);
					values.splice(index, count);
					heights.remove(index, count);
				}
				const index = random(values.length + 1);
				const prefix = values
					.slice(0, index)
					.reduce((sum, value) => sum + value, 0);
				const total = values.reduce((sum, value) => sum + value, 0);
				const y = random(Math.ceil(total * 4) + 9) / 4 - 1;
				let remaining = y;
				const containing = values.findIndex((value) => {
					remaining -= value;
					return remaining < 0;
				});
				expect(heights.toArray()).toEqual(values);
				expect(heights.size).toBe(values.length);
				expect(heights.heightOf(index)).toBe(values[index] ?? 0);
				expect(heights.totalHeight()).toBe(total);
				expect(heights.offsetOf(index)).toBe(prefix);
				expect(heights.indexAtOffset(y)).toBe(
					containing < 0 ? values.length - 1 : containing,
				);
			}
		});
	}
});
