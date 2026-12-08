import { describe, expect, it } from "vitest";
import { parseMarkdown, serializeMarkdown } from "../src/core";
import { textOf } from "../src/model/inline";
import type { Block } from "../src/model/types";
import {
	type BenchBlockType,
	BLOCK_MIX,
	createRandom,
	docStats,
	findTypingTarget,
	generateBlocks,
	generateMarkdown,
	LIST_TYPES,
} from "./genDoc";

const CJK = /[㐀-鿿]/;
const shape = (blocks: Block[]) =>
	blocks.map((b) => [b.id, b.type, b.props.level ?? b.props.indent]);

describe("createRandom", () => {
	it("repeats the same sequence for the same seed and stream", () => {
		const a = createRandom(7);
		const b = createRandom(7);
		const seqA = Array.from({ length: 50 }, () => a.uint32());
		const seqB = Array.from({ length: 50 }, () => b.uint32());
		expect(seqA).toEqual(seqB);
		const c = createRandom(7, 1);
		expect(Array.from({ length: 50 }, () => c.uint32())).not.toEqual(seqA);
	});

	it("keeps int() within its inclusive bounds and reaches both ends", () => {
		const rng = createRandom(3);
		const seen = new Set<number>();
		for (let i = 0; i < 2000; i++) {
			const n = rng.int(2, 5);
			expect(n).toBeGreaterThanOrEqual(2);
			expect(n).toBeLessThanOrEqual(5);
			seen.add(n);
		}
		expect([...seen].sort()).toEqual([2, 3, 4, 5]);
	});
});

describe("generateBlocks", () => {
	it("is deterministic for a given seed and differs between seeds", () => {
		const a = generateBlocks({ blocks: 2000, seed: 42, locale: "mixed" });
		const b = generateBlocks({ blocks: 2000, seed: 42, locale: "mixed" });
		expect(b).toEqual(a);
		expect(JSON.stringify(b)).toBe(JSON.stringify(a));
		const c = generateBlocks({ blocks: 2000, seed: 43, locale: "mixed" });
		expect(c).not.toEqual(a);
	});

	it("returns exactly the requested number of blocks, starting with an H1", () => {
		for (const n of [1, 2, 99, 100, 101, 1234]) {
			const blocks = generateBlocks({ blocks: n });
			expect(blocks).toHaveLength(n);
			expect(blocks[0]).toMatchObject({ type: "heading", props: { level: 1 } });
		}
	});

	it("makes a shorter document a prefix of a longer one", () => {
		const long = generateBlocks({ blocks: 1500, seed: 5 });
		expect(generateBlocks({ blocks: 333, seed: 5 })).toEqual(
			long.slice(0, 333),
		);
	});

	it("gives every block a unique 16-character id", () => {
		const blocks = generateBlocks({ blocks: 20_000, seed: 1 });
		const ids = new Set(blocks.map((b) => b.id));
		expect(ids.size).toBe(blocks.length);
		for (const b of blocks.slice(0, 500))
			expect(b.id).toMatch(/^[0-9A-Za-z]{16}$/);
	});

	it("mixes block types in the designed proportions", () => {
		for (const n of [1000, 10_000]) {
			for (const seed of [1, 2, 3]) {
				const { types } = docStats(generateBlocks({ blocks: n, seed }));
				const share = (type: string) => (types[type] ?? 0) / n;
				for (const [type, target] of Object.entries(BLOCK_MIX)) {
					expect(
						Math.abs(share(type) - target),
						`${type} @ ${n}/${seed}`,
					).toBeLessThan(0.015);
				}
				const lists = share("bulleted") + share("numbered") + share("todo");
				expect(Math.abs(share("paragraph") - 0.6)).toBeLessThan(0.02);
				expect(Math.abs(lists - 0.2)).toBeLessThan(0.02);
				expect(Object.keys(types).sort()).toEqual(
					Object.keys(BLOCK_MIX).sort(),
				);
			}
		}
	});

	it("groups list items into runs, some of them nested", () => {
		const blocks = generateBlocks({ blocks: 5000, seed: 9 });
		let runs = 0;
		let items = 0;
		let nested = 0;
		blocks.forEach((b, i) => {
			if (!LIST_TYPES.has(b.type)) return;
			items++;
			if (blocks[i - 1]?.type !== b.type) runs++;
			if (Number(b.props.indent) > 0) nested++;
		});
		expect(items / runs).toBeGreaterThan(2.5);
		expect(nested / items).toBeGreaterThan(0.05);
		// A run never starts nested: the first item after a non-list block is at the root.
		blocks.forEach((b, i) => {
			if (
				LIST_TYPES.has(b.type) &&
				!LIST_TYPES.has(blocks[i - 1]?.type ?? "")
			) {
				expect(b.props.indent).toBe(0);
			}
		});
	});

	it("writes Chinese, English or both, with the same structure for every locale", () => {
		const opts = { blocks: 3000, seed: 11 } as const;
		const zh = generateBlocks({ ...opts, locale: "zh" });
		const en = generateBlocks({ ...opts, locale: "en" });
		const mixed = generateBlocks({ ...opts, locale: "mixed" });
		const paragraphs = (blocks: Block[]) =>
			blocks
				.filter((b) => b.type === "paragraph")
				.map((b) => textOf(b.content));
		expect(paragraphs(zh).every((t) => CJK.test(t))).toBe(true);
		expect(paragraphs(en).some((t) => CJK.test(t))).toBe(false);
		const mixedCjk = paragraphs(mixed).filter((t) => CJK.test(t)).length;
		expect(mixedCjk / paragraphs(mixed).length).toBeGreaterThan(0.25);
		expect(mixedCjk / paragraphs(mixed).length).toBeLessThan(0.75);
		expect(shape(en)).toEqual(shape(zh));
		expect(shape(mixed)).toEqual(shape(zh));
	});

	it("averages about 50 words per block (the design's 100k blocks / 5M 字)", () => {
		for (const locale of ["zh", "en", "mixed"] as const) {
			const stats = docStats(generateBlocks({ blocks: 5000, seed: 2, locale }));
			const perBlock = stats.words / stats.blocks;
			expect(perBlock, locale).toBeGreaterThan(42);
			expect(perBlock, locale).toBeLessThan(58);
		}
	});

	it("uses inline marks in text blocks", () => {
		const blocks = generateBlocks({ blocks: 2000, seed: 4 });
		const marks = new Set<string>();
		for (const b of blocks)
			for (const run of b.content ?? [])
				for (const k of Object.keys(run.marks ?? {})) marks.add(k);
		expect([...marks].sort()).toEqual([
			"bg",
			"bold",
			"code",
			"color",
			"italic",
			"link",
			"strike",
		]);
	});
});

describe("generateMarkdown", () => {
	it("serializes the generated blocks", () => {
		const opts = { blocks: 500, seed: 3 };
		expect(generateMarkdown(opts)).toBe(
			serializeMarkdown(generateBlocks(opts)),
		);
	});

	it("survives a Markdown round trip with the same block types", () => {
		for (const locale of ["zh", "en", "mixed"] as const) {
			const blocks = generateBlocks({ blocks: 3000, seed: 8, locale });
			const markdown = serializeMarkdown(blocks);
			const parsed = parseMarkdown(markdown);
			expect(parsed.map((b) => b.type)).toEqual(blocks.map((b) => b.type));
			expect(serializeMarkdown(parsed)).toBe(markdown);
		}
	});
});

describe("findTypingTarget", () => {
	it("finds an unmarked paragraph near the middle", () => {
		const blocks = generateBlocks({ blocks: 10_000, seed: 1 });
		const i = findTypingTarget(blocks);
		expect(Math.abs(i - 5000)).toBeLessThan(50);
		const block = blocks[i];
		expect(block.type).toBe("paragraph");
		expect(block.content?.[block.content.length - 1].marks).toBeUndefined();
	});

	it("returns -1 when there is no paragraph", () => {
		const blocks: Block[] = [{ id: "a", type: "divider", props: {} }];
		expect(findTypingTarget(blocks)).toBe(-1);
	});
});

describe("docStats", () => {
	it("counts blocks, characters, words and types", () => {
		const blocks: Block[] = [
			{
				id: "a",
				type: "paragraph",
				props: {},
				content: [{ text: "hello world" }],
			},
			{ id: "b", type: "paragraph", props: {}, content: [{ text: "中文" }] },
			{ id: "c", type: "code", props: { language: "", code: "x = 1" } },
		];
		expect(docStats(blocks)).toEqual({
			blocks: 3,
			chars: 11 + 2 + 5,
			words: 2 + 2 + 2,
			types: { paragraph: 2, code: 1 } satisfies Partial<
				Record<BenchBlockType, number>
			>,
		});
	});
});
