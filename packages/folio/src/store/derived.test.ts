import { describe, expect, it } from "vitest";
import { countWords, plainTextOf } from "../markdown";
import { random, randomDoc, randomEdit } from "../markdown/fixtures";
import { textOf } from "../model/inline";
import { createBlock, registerSchema } from "../model/schema";
import type { Block } from "../model/types";
import { EditorStore } from "./store";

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

describe("document statistics", () => {
	it("matches counting the whole document across random edits", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const r = random(seed);
			let blocks = randomDoc(r, 30);
			const store = new EditorStore(blocks);
			for (let step = 0; step < 60; step++) {
				blocks = randomEdit(r, blocks);
				store.commit(blocks);
				if (r() < 0.6) expect(store.getStats()).toEqual(fullStats(blocks));
			}
			expect(store.getStats()).toEqual(fullStats(blocks));
		}
	});

	it("counts words that the separator keeps apart", () => {
		const blocks = [paragraph("one two"), paragraph("三四"), paragraph("")];
		expect(new EditorStore(blocks).getStats()).toEqual({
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
		const store = new EditorStore(blocks);
		expect(store.getStats().words).toBe(40);
		expect(calls).toBe(40);
		const next = blocks.slice();
		next[20] = { ...next[20], content: [{ text: "a b c" }] };
		store.update(next[20].id, () => next[20]);
		expect(store.getStats().words).toBe(42);
		expect(calls).toBe(41);
		// Removing and moving blocks reuses the cached counts.
		const moved = [next[39], ...next.slice(0, 10), ...next.slice(11, 39)];
		store.commit(moved);
		expect(store.getStats().words).toBe(41);
		expect(calls).toBe(41);
	});

	it("returns the same object while the totals do not change", () => {
		const blocks = [paragraph("a b"), paragraph("c")];
		const store = new EditorStore(blocks);
		const first = store.getStats();
		store.commit([blocks[1], blocks[0]]);
		expect(store.getStats()).toBe(first);
		store.commit([paragraph("x y z w")]);
		expect(store.getStats()).not.toBe(first);
	});
});

describe("document outline", () => {
	it("matches the headings of random documents", () => {
		const r = random(7);
		let blocks = randomDoc(r, 40);
		const store = new EditorStore(blocks);
		for (let step = 0; step < 200; step++) {
			blocks = randomEdit(r, blocks);
			store.commit(blocks);
			expect(store.getOutline()).toEqual(fullOutline(blocks));
		}
	});

	it("keeps the same array until a heading changes", () => {
		const blocks = [heading("A"), paragraph("text"), heading("B", 2)];
		const store = new EditorStore(blocks);
		const first = store.getOutline();
		expect(first).toEqual([
			{ id: blocks[0].id, level: 1, text: "A" },
			{ id: blocks[2].id, level: 2, text: "B" },
		]);
		const edited = [blocks[0], paragraph("more text"), blocks[2]];
		store.commit(edited);
		expect(store.getOutline()).toBe(first);
		const renamed = [
			blocks[0],
			edited[1],
			{ ...blocks[2], content: [{ text: "C" }] },
		];
		store.update(renamed[2].id, () => renamed[2]);
		const second = store.getOutline();
		expect(second).not.toBe(first);
		// Unchanged headings keep their entries.
		expect(second[0]).toBe(first[0]);
		expect(second[1]).toEqual({ id: blocks[2].id, level: 2, text: "C" });
	});
});

describe("document title", () => {
	it("tracks title precedence through edits, insertions and removals", () => {
		const blank = heading(" ");
		const first = paragraph("First\nSecond line");
		const store = new EditorStore([blank, first]);
		expect(store.getTitle()).toBe("First");

		const later = heading("Later", 2);
		store.insertAfter(first.id, [later]);
		expect(store.getTitle()).toBe("Later");

		const earlier = heading("Earlier");
		store.splice(1, 0, [earlier]);
		expect(store.getTitle()).toBe("Earlier");
		store.update(earlier.id, (block) => ({
			...block,
			content: [{ text: " " }],
		}));
		expect(store.getTitle()).toBe("Later");

		store.remove([later.id]);
		expect(store.getTitle()).toBe("First");
		store.remove([first.id]);
		expect(store.getTitle()).toBe("");
		store.insertAfter(blank.id, [paragraph("Now titled")]);
		expect(store.getTitle()).toBe("Now titled");
	});
});
