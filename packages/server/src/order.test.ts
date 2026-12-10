import { describe, expect, it } from "vitest";
import { keyBetween, keysBetween, validateKey } from "./order";

function rng(seed: number) {
	return () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed / 0x7fffffff;
	};
}

describe("sort keys", () => {
	it("orders random insertions and stays valid", () => {
		const random = rng(7);
		const keys: string[] = [];
		for (let i = 0; i < 3000; i++) {
			const at = Math.floor(random() * (keys.length + 1));
			const key = keyBetween(keys[at - 1] ?? null, keys[at] ?? null);
			validateKey(key);
			keys.splice(at, 0, key);
		}
		const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
		expect(keys).toEqual(sorted);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("keeps keys short when appending or prepending", () => {
		let last: string | null = null;
		let first: string | null = null;
		for (let i = 0; i < 20000; i++) last = keyBetween(last, null);
		for (let i = 0; i < 20000; i++) first = keyBetween(null, first);
		expect(last?.length).toBeLessThanOrEqual(5);
		expect(first?.length).toBeLessThanOrEqual(5);
	});

	it("spreads bulk keys between two keys", () => {
		const keys = keysBetween("a0", "a1", 500);
		expect(keys).toHaveLength(500);
		expect(
			keys.every(
				(k, i) => k > "a0" && k < "a1" && (i === 0 || keys[i - 1] < k),
			),
		).toBe(true);
		expect(Math.max(...keys.map((k) => k.length))).toBeLessThan(8);
	});

	it("rejects malformed keys", () => {
		expect(() => keyBetween("a0", "a0")).toThrow();
		expect(() => validateKey("a00")).toThrow();
		expect(() => validateKey("a-")).toThrow();
	});
});
