import { describe, expect, it } from "vitest";
import { countWords, plainTextOf } from "../markdown";
import { random, randomDoc, randomEdit } from "../markdown/fixtures";
import { textOf } from "../model/inline";
import { createBlock, registerSchema } from "../model/schema";
import type { Block } from "../model/types";
import { OutlineBuilder, StatsCounter } from "./derived";

/** The status bar's original, whole-document computation. */
function fullStats(blocks: Block[]) {
	const text = blocks.map(plainTextOf).join("\n");
	const words = countWords(text);
	return {
		words,
		chars: text.replace(/\s/g, "").length,
		minutes: Math.max(1, Math.round(words / 300)),
	};
}

/** The outline's original computation. */
function fullOutline(blocks: Block[]) {
	return blocks
		.filter((b) => b.type === "heading")
		.map((b) => ({
			id: b.id,
			level: Number(b.props.level) || 1,
			text: textOf(b.content),
		}));
}

const paragraph = (text: string) =>
	createBlock("paragraph", {}, [{ text }]) as Block;
const heading = (text: string, level = 1) =>
	createBlock("heading", { level }, [{ text }]) as Block;

describe("StatsCounter", () => {
	it("matches counting the whole document across random edits", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const r = random(seed);
			const counter = new StatsCounter();
			let blocks = randomDoc(r, 30);
			for (let step = 0; step < 60; step++) {
				blocks = randomEdit(r, blocks);
				// Skip some reads so one update spans several edits.
				if (r() < 0.6) expect(counter.get(blocks)).toEqual(fullStats(blocks));
			}
			expect(counter.get(blocks)).toEqual(fullStats(blocks));
		}
	});

	it("counts words that the separator keeps apart", () => {
		const blocks = [paragraph("one two"), paragraph("三四"), paragraph("")];
		expect(new StatsCounter().get(blocks)).toEqual({
			words: 4,
			chars: 8,
			minutes: 1,
		});
	});

	it("re-counts only the blocks that changed", () => {
		let calls = 0;
		registerSchema({
			type: "stat-counted",
			content: true,
			defaults: () => ({}),
			plainText: (b) => {
				calls++;
				return textOf(b.content);
			},
			toMarkdown: (b) => textOf(b.content),
			toHtml: () => "",
		});
		const blocks = Array.from(
			{ length: 40 },
			(_, i) => createBlock("stat-counted", {}, [{ text: `w${i}` }]) as Block,
		);
		const counter = new StatsCounter();
		expect(counter.get(blocks).words).toBe(40);
		expect(calls).toBe(40);
		const next = blocks.slice();
		next[20] = { ...next[20], content: [{ text: "a b c" }] };
		expect(counter.get(next).words).toBe(42);
		expect(calls).toBe(41);
		// Removing and moving blocks reuses the cached counts.
		const moved = [next[39], ...next.slice(0, 10), ...next.slice(11, 39)];
		expect(counter.get(moved).words).toBe(41);
		expect(calls).toBe(41);
	});

	it("returns the same object while the totals do not change", () => {
		const counter = new StatsCounter();
		const blocks = [paragraph("a b"), paragraph("c")];
		const first = counter.get(blocks);
		expect(counter.get([blocks[1], blocks[0]])).toBe(first);
		expect(counter.get([paragraph("x y z w")])).not.toBe(first);
	});
});

describe("OutlineBuilder", () => {
	it("matches the headings of random documents", () => {
		const r = random(7);
		const outline = new OutlineBuilder();
		let blocks = randomDoc(r, 40);
		for (let step = 0; step < 200; step++) {
			blocks = randomEdit(r, blocks);
			expect(outline.get(blocks)).toEqual(fullOutline(blocks));
		}
	});

	it("keeps the same array until a heading changes", () => {
		const outline = new OutlineBuilder();
		const blocks = [heading("A"), paragraph("text"), heading("B", 2)];
		const first = outline.get(blocks);
		expect(first).toEqual([
			{ id: blocks[0].id, level: 1, text: "A" },
			{ id: blocks[2].id, level: 2, text: "B" },
		]);
		const edited = [blocks[0], paragraph("more text"), blocks[2]];
		expect(outline.get(edited)).toBe(first);
		const renamed = [
			blocks[0],
			edited[1],
			{ ...blocks[2], content: [{ text: "C" }] },
		];
		const second = outline.get(renamed);
		expect(second).not.toBe(first);
		// Unchanged headings keep their entries.
		expect(second[0]).toBe(first[0]);
		expect(second[1]).toEqual({ id: blocks[2].id, level: 2, text: "C" });
	});
});
