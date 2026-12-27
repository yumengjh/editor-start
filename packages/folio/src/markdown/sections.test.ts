import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { createBlock } from "../model/schema";
import type { Block } from "../model/types";
import { random, randomDoc, randomEdit } from "./fixtures";
import { parseMarkdown, serializeHtml } from "./index";
import {
	canSplitBefore,
	HtmlSections,
	joinSections,
	sectionOfBlock,
	sectionStarts,
	topLevelElementOf,
} from "./sections";

const SAMPLE = `# Title

Intro paragraph with **bold** and a [link](https://example.com).

1. one
2. two
   - nested
   - nested two
3. three

Between lists.

4. continues
5. numbering

- [ ] todo
- [x] done

> quote

\`\`\`ts
const a = 1;
\`\`\`

| a | b |
| - | - |
| 1 | 2 |

---

## Second

Text.
`;

/** With ids that are always the same: they decide where the sections are cut. */
function paragraphs(count: number): Block[] {
	return Array.from({ length: count }, (_, i) => ({
		...createBlock(i % 7 === 0 ? "heading" : "paragraph", { level: 2 }, [
			{ text: `block ${i}` },
		]),
		id: `block-${i}`,
	}));
}

describe("html sections", () => {
	it("join to the full HTML for random documents", () => {
		for (let seed = 1; seed <= 60; seed++) {
			const r = random(seed);
			const blocks = randomDoc(r, 20 + Math.floor(r() * 400));
			for (const options of [
				{},
				{ min: 1, max: 2, spread: 1 },
				{ min: 3, max: 9, spread: 4 },
			]) {
				const { sections } = new HtmlSections(options).build(blocks);
				expect(joinSections(sections)).toBe(serializeHtml(blocks));
			}
		}
	});

	it("join to the full HTML for the Markdown sample", () => {
		const blocks = parseMarkdown(SAMPLE);
		const { sections, starts } = new HtmlSections({
			min: 1,
			max: 1,
			spread: 1,
		}).build(blocks);
		expect(sections.length).toBeGreaterThan(5);
		expect(starts[0]).toBe(0);
		expect(joinSections(sections)).toBe(serializeHtml(blocks));
	});

	it("stay equal to the full HTML through random edits", () => {
		const r = random(7);
		let blocks = randomDoc(r, 300);
		const cache = new HtmlSections({ min: 2, max: 12, spread: 4 });
		for (let step = 0; step < 200; step++) {
			blocks = randomEdit(r, blocks);
			expect(joinSections(cache.build(blocks).sections)).toBe(
				serializeHtml(blocks),
			);
		}
	});

	it("never cut inside a list or before a nested block", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const blocks = randomDoc(random(seed), 500);
			const starts = sectionStarts(blocks, { min: 1, max: 1, spread: 1 });
			for (const start of starts.slice(1)) {
				expect(canSplitBefore(blocks, start)).toBe(true);
				expect(blocks[start].props.indent ?? 0).toBe(0);
			}
		}
	});

	it("make sections of a few dozen blocks", () => {
		const blocks = paragraphs(10_000);
		const { sections } = new HtmlSections().build(blocks);
		const sizes = sections.map((section) => section.blocks.length);
		expect(Math.max(...sizes)).toBeLessThanOrEqual(96);
		const mean = blocks.length / sections.length;
		expect(mean).toBeGreaterThan(10);
		expect(mean).toBeLessThan(64);
	});

	it("regenerate only the section of the changed block", () => {
		const blocks = paragraphs(2_000);
		const cache = new HtmlSections();
		const first = cache.build(blocks);
		for (const section of first.sections) section.html();
		const generated = cache.generations;
		expect(generated).toBe(first.sections.length);

		const index = 1_234;
		const changed = [...blocks];
		changed[index] = { ...blocks[index], content: [{ text: "changed" }] };
		const second = cache.build(changed);
		expect(second.sections.length).toBe(first.sections.length);
		const owner = sectionOfBlock(second.starts, index);
		second.sections.forEach((section, i) => {
			if (i === owner) expect(section).not.toBe(first.sections[i]);
			else expect(section).toBe(first.sections[i]);
		});
		for (const section of second.sections) section.html();
		expect(cache.generations).toBe(generated + 1);
		expect(joinSections(second.sections)).toBe(serializeHtml(changed));
	});

	it("keep the other sections when a block is inserted or removed", () => {
		const blocks = paragraphs(2_000);
		const cache = new HtmlSections();
		const before = cache.build(blocks).sections;
		const inserted = [...blocks];
		inserted.splice(1_000, 0, {
			...createBlock("paragraph", {}, [{ text: "new" }]),
			id: "new",
		});
		const after = cache.build(inserted).sections;
		const kept = after.filter((section) => before.includes(section)).length;
		expect(kept).toBeGreaterThanOrEqual(before.length - 3);
		const removed = [...blocks];
		removed.splice(500, 1);
		const again = cache.build(removed).sections;
		expect(
			again.filter((section) => before.includes(section)).length,
		).toBeGreaterThanOrEqual(before.length - 3);
	});

	it("find a block's section and its element", () => {
		const blocks = parseMarkdown(SAMPLE);
		const { sections, starts } = new HtmlSections({
			min: 1,
			max: 1,
			spread: 1,
		}).build(blocks);
		for (let index = 0; index < blocks.length; index++) {
			const s = sectionOfBlock(starts, index);
			expect(starts[s]).toBeLessThanOrEqual(index);
			expect(starts[s + 1] ?? blocks.length).toBeGreaterThan(index);
		}
		// Top-level elements of the sample: h1 p ol p ol ul blockquote pre table hr h2 p.
		const text = (block: Block) =>
			block.content?.map((run) => run.text).join("") ?? "";
		const at = (label: string) =>
			blocks.findIndex((block) => text(block) === label);
		const expected: Array<[string, number]> = [
			["Title", 0],
			["one", 2],
			["nested two", 2],
			["three", 2],
			["Between lists.", 3],
			["numbering", 4],
			["done", 5],
			["Second", 10],
			["Text.", 11],
		];
		for (const [label, element] of expected) {
			expect(at(label), label).toBeGreaterThanOrEqual(0);
			expect(topLevelElementOf(blocks, at(label)), label).toBe(element);
		}
		expect(sections.length).toBeGreaterThan(1);
	});

	it("handle empty documents", () => {
		const { sections, starts } = new HtmlSections().build([]);
		expect(sections).toEqual([]);
		expect(starts).toEqual([]);
		expect(joinSections(sections)).toBe(serializeHtml([]));
	});
});
