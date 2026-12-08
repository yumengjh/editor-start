import { describe, expect, it, vi } from "vitest";
import type { Block } from "../model/types";
import {
	canonicalizeBlock,
	canonicalJson,
	hash128,
	hashBlock,
	hashBlocks,
} from "./canonical";

describe("canonicalJson", () => {
	it("sorts nested object keys lexicographically and keeps arrays ordered", () => {
		const value = {
			z: [{ second: 2, first: 1 }, 0],
			"2": "two",
			"10": "ten",
			...Object.fromEntries([["__proto__", "own"]]),
		};
		expect(canonicalJson(value)).toBe(
			'{"10":"ten","2":"two","__proto__":"own","z":[{"first":1,"second":2},0]}',
		);
	});

	it("keeps native JSON omission, null conversion, and toJSON semantics", () => {
		const sparse = Array<unknown>(3);
		sparse[1] = undefined;
		sparse[2] = Number.NaN;
		const value = {
			missing: undefined,
			sparse,
			date: new Date("2026-01-01T00:00:00.000Z"),
			negativeZero: -0,
			toJsonValue: { toJSON: (key: string) => ({ key, value: Infinity }) },
		};
		expect(JSON.parse(canonicalJson(value))).toEqual(
			JSON.parse(JSON.stringify(value)),
		);
		expect(() => canonicalJson(undefined)).toThrow(TypeError);
	});
});

describe("block hashing", () => {
	it("uses the first 128 bits of SHA-256", async () => {
		await expect(hash128("abc")).resolves.toBe(
			"ba7816bf8f01cfea414140de5dae2223",
		);
		await expect(hash128("")).resolves.toBe("e3b0c44298fc1c149afbf4c8996fb924");
	});

	it("ignores block identity and normalizes inline runs without mutating them", async () => {
		const first: Block = {
			id: "original",
			type: "paragraph",
			content: [
				{ text: "你", marks: { italic: true, bold: true } },
				{ text: "", marks: { code: true } },
				{ text: "好", marks: { bold: true, italic: true } },
			],
			props: { nested: { two: 2, one: 1 }, omit: undefined },
		};
		const second: Block = {
			id: "other",
			type: "paragraph",
			content: [{ text: "你好", marks: { bold: true, italic: true } }],
			props: { nested: { one: 1, two: 2 } },
		};
		const canonical = canonicalizeBlock(first);
		expect(canonical).not.toHaveProperty("id");
		expect(canonical.content).toEqual(second.content);
		expect(first.content).toHaveLength(3);
		const hash = await hashBlock(first);
		expect(hash).toBe(await hashBlock(second));
		expect(hash).not.toBe(await hashBlock({ ...second, type: "heading" }));
		expect(hash).not.toBe(
			await hashBlock({ ...second, content: [{ text: "你好" }] }),
		);
	});

	it("normalizes table cells while including alignment and other JSON data", async () => {
		const table = {
			type: "table",
			props: {
				rows: [[[{ text: "a" }, { text: "" }, { text: "b" }], []]],
				align: ["left", null],
				metadata: { id: "retained" },
			},
		};
		const canonical = canonicalizeBlock(table);
		expect(canonical.props).toEqual({
			...table.props,
			rows: [[[{ text: "ab" }], []]],
		});
		const hash = await hashBlock(table);
		expect(hash).toBe(await hashBlock(canonical));
		expect(hash).not.toBe(
			await hashBlock({
				...canonical,
				props: { ...canonical.props, align: ["right", null] },
			}),
		);
		expect(hash).not.toBe(await hashBlock({ ...table, type: "custom" }));
		expect(canonicalizeBlock({ ...table, type: "custom" }).props).toEqual(
			table.props,
		);
	});

	it("bounds concurrent digests and keeps the input order", async () => {
		const blocks = Array.from({ length: 33 }, (_, value) => ({
			type: "custom",
			props: { value },
		}));
		const expected = await Promise.all(blocks.map(hashBlock));
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		let pending = 0;
		let peak = 0;
		const spy = vi
			.spyOn(crypto.subtle, "digest")
			.mockImplementation(async (algorithm, data) => {
				peak = Math.max(peak, ++pending);
				try {
					return await digest(algorithm, data);
				} finally {
					pending--;
				}
			});
		try {
			await expect(hashBlocks(blocks)).resolves.toEqual(expected);
			await expect(hashBlocks([])).resolves.toEqual([]);
			expect(peak).toBeGreaterThan(1);
			expect(peak).toBeLessThanOrEqual(8);
		} finally {
			spy.mockRestore();
		}
	});
});
