import { expect, it } from "vitest";
import type { StickyElement, TextElement } from "./model";
import { fitText, LINE_HEIGHT, layoutText, wrapText } from "./text";

it("wraps at spaces, keeps every character, and breaks words that are too wide", () => {
	const text = "the quick brown fox jumps over the lazy dog";
	const lines = wrapText(text, 10, 80);
	expect(lines.length).toBeGreaterThan(2);
	expect(lines.join("")).toBe(text);
	for (const line of lines.slice(0, -1)) expect(line).toMatch(/ $/);
	const long = "a".repeat(60);
	const parts = wrapText(long, 10, 80);
	expect(parts.length).toBeGreaterThan(2);
	expect(parts.join("")).toBe(long);
	// Never loops, however narrow.
	expect(wrapText("你好", 100, 1)).toEqual(["你", "好"]);
});

it("breaks between Chinese characters, but not before closing punctuation", () => {
	const lines = wrapText("一二三四五，六七八九十。", 10, 50);
	expect(lines.join("")).toBe("一二三四五，六七八九十。");
	expect(lines.length).toBeGreaterThan(1);
	for (const line of lines) expect(line).not.toMatch(/^[，。]/);
});

it("keeps line breaks, empty lines and emoji", () => {
	expect(wrapText("a\n\nb", 10, 100)).toEqual(["a", "", "b"]);
	expect(wrapText("👍👍👍", 10, 20).join("")).toBe("👍👍👍");
});

it("shrinks the text of a sticky note until it fits", () => {
	const note: StickyElement = {
		id: "n",
		type: "sticky",
		x: 0,
		y: 0,
		w: 160,
		h: 160,
		text: "short",
		fontSize: 20,
		fill: "#ffe27a",
	};
	expect(layoutText(note).fontSize).toBe(20);
	const full = layoutText({ ...note, text: "很长的内容".repeat(30) });
	expect(full.fontSize).toBeLessThan(20);
	expect(full.height).toBeLessThanOrEqual(full.area.h);
	const over = layoutText({ ...note, text: "很长的内容".repeat(900) });
	expect(over.fontSize).toBe(6);
});

it("gives a text the size of its content", () => {
	const text: TextElement = {
		id: "t",
		type: "text",
		x: 5,
		y: 5,
		w: 1,
		h: 1,
		text: "one\ntwo and more",
		fontSize: 20,
	};
	const free = fitText(text);
	expect(free.h).toBeCloseTo(2 * 20 * LINE_HEIGHT);
	expect(free.w).toBeGreaterThan(100);
	const wrapped = fitText({ ...text, w: 60, wrap: true });
	expect(wrapped.w).toBe(60);
	expect(wrapped.h).toBeGreaterThan(free.h);
	expect(fitText(free)).toBe(free);
});
