import { expect, test } from "vitest";
import {
	gridOf,
	levelIndex,
	levelsOf,
	partsOf,
	quoteOf,
	samePlaces,
} from "./places";
import type { DocBlock, Level, MarkPart, Place } from "./types";

const para = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const heading = (id: string, level: number): DocBlock => ({
	...para(id, id),
	type: "heading",
	props: { level },
});
const table = (id: string, rows: string[][]): DocBlock => ({
	id,
	type: "table",
	props: { rows: rows.map((row) => row.map((text) => [{ text }])) },
});
const words = (block: string, from: number, to: number): Place => ({
	kind: "text",
	block,
	from,
	to,
});
const cells = (
	block: string,
	from: [number, number],
	to: [number, number],
): Place => ({ kind: "cells", block, from, to });
const whole = (...ids: string[]) =>
	ids.map((block): Place => ({ kind: "block", block }));

const doc: DocBlock[] = [
	para("intro", "开头。"),
	heading("A", 1),
	para("text", "你好。再见！"),
	heading("A1", 2),
	para("short", "小节。"),
	table("table", [
		["a", "b"],
		["c", "d"],
	]),
	heading("B", 1),
	{ id: "code", type: "code", props: { code: "one\ntwo\n" } },
	{ id: "image", type: "image", props: { src: "x", alt: "a cat" } },
];
const names = (levels: Level[]) => levels.map((level) => level.name);

test("remembers the words and what is around them", () => {
	expect(partsOf(doc, [words("text", 3, 5)])).toEqual([
		{
			kind: "text",
			block: "text",
			from: 3,
			to: 5,
			quote: "再见",
			around: ["你好。", "！"],
		},
	]);
	const long = para("long", `${"😀".repeat(20)}x${"😀".repeat(20)}`);
	const [part] = partsOf([long], [words("long", 40, 41)]);
	// 32 units are 16 of them.
	expect(part).toMatchObject({
		quote: "x",
		around: ["😀".repeat(16), "😀".repeat(16)],
	});
	const odd = para("odd", `${"😀".repeat(20)}ax`);
	const [other] = partsOf([odd], [words("odd", 41, 42)]);
	// One unit is left out rather than half a character kept.
	expect(other).toMatchObject({ around: [`${"😀".repeat(15)}a`, ""] });
});

test("takes places as far as they exist", () => {
	expect(partsOf(doc, whole("gone"))).toEqual([]);
	expect(partsOf(doc, [words("text", 99, 3)])).toMatchObject([
		{ from: 3, to: 6, quote: "再见！" },
	]);
	expect(partsOf([para("e", "a😀b")], [words("e", 2, 4)])).toMatchObject([
		{ from: 1, to: 4, quote: "😀b" },
	]);
	expect(partsOf(doc, [cells("table", [1, 1], [9, 0])])).toMatchObject([
		{ from: [1, 0], to: [1, 1], quote: "c\td" },
	]);
	// Nothing cannot be found again: the block can.
	expect(partsOf(doc, [words("text", 2, 2)])).toEqual([
		{ kind: "block", block: "text", quote: "你好。再见！" },
	]);
	expect(partsOf(doc, [words("image", 0, 1)])).toEqual([
		{ kind: "block", block: "image", quote: "a cat" },
	]);
});

test("reads tables that are not even", () => {
	expect(gridOf(table("t", [["a"], ["b\tc", "d"]]))).toEqual([
		["a", ""],
		["b c", "d"],
	]);
	expect(gridOf(table("t", []))).toBeUndefined();
	expect(gridOf({ id: "t", type: "table", props: {} })).toBeUndefined();
	expect(partsOf([table("t", [])], [cells("t", [0, 0], [0, 0])])).toEqual([
		{ kind: "block", block: "t", quote: "" },
	]);
});

test("goes from words to the document", () => {
	const levels = levelsOf(doc, [words("text", 1, 2)]);
	expect(levels).toEqual([
		{ name: "words", places: [words("text", 1, 2)] },
		{ name: "sentence", places: [words("text", 0, 3)] },
		{ name: "paragraph", places: whole("text") },
		{ name: "section", places: whole("A", "text", "A1", "short", "table") },
		{ name: "document", places: whole(...doc.map((block) => block.id)) },
	]);
});

test("finds the sentence of a caret, and several of a selection", () => {
	const tapped = levelsOf(doc, [words("text", 4, 4)]);
	expect(tapped[0]).toEqual({
		name: "sentence",
		places: [words("text", 3, 6)],
	});
	const blocks = [para("p", "一。二。三。"), para("q", "x")];
	expect(levelsOf(blocks, [words("p", 1, 3)])[1]).toEqual({
		name: "sentence",
		places: [words("p", 0, 4)],
	});
	// The space before the next sentence is not that sentence.
	const spaced = [para("p", "One. Two. Three."), para("q", "x")];
	expect(levelsOf(spaced, [words("p", 0, 5)])[0]).toMatchObject({
		name: "sentence",
	});
});

test("a section ends at the next heading that is not beneath it", () => {
	const section = (id: string) =>
		levelsOf(doc, whole(id)).find((level) => level.name === "section")?.places;
	expect(section("A")).toEqual(whole("A", "text", "A1", "short", "table"));
	expect(section("short")).toEqual(whole("A1", "short", "table"));
	expect(section("image")).toEqual(whole("B", "code", "image"));
	const start = [para("a", "x"), para("b", "y"), heading("C", 6)];
	expect(levelsOf(start, whole("a"))[1]).toEqual({
		name: "section",
		places: whole("a", "b"),
	});
});

test("goes from a cell to its section", () => {
	const levels = levelsOf(doc, [cells("table", [0, 1], [0, 1])]);
	expect(levels).toEqual([
		{ name: "cell", places: [cells("table", [0, 1], [0, 1])] },
		{ name: "row", places: [cells("table", [0, 0], [0, 1])] },
		{ name: "column", places: [cells("table", [0, 1], [1, 1])] },
		{ name: "table", places: whole("table") },
		{ name: "section", places: whole("A1", "short", "table") },
	]);
	expect(names(levelsOf(doc, [cells("table", [0, 0], [1, 0])]))).toEqual([
		"column",
		"table",
		"section",
	]);
});

test("goes from code to its line and block", () => {
	const levels = levelsOf(doc, [words("code", 4, 5)]);
	expect(names(levels)).toEqual(["words", "line", "block", "section"]);
	expect(levels[1].places).toEqual([words("code", 4, 7)]);
	// The last line is empty.
	expect(names(levelsOf(doc, [words("code", 8, 8)]))).toEqual([
		"block",
		"section",
	]);
});

test("goes from other blocks to their section", () => {
	expect(names(levelsOf(doc, whole("image")))).toEqual(["block", "section"]);
});

test("across blocks there is no sentence", () => {
	const levels = levelsOf(doc, [words("text", 4, 6), words("A1", 0, 1)]);
	expect(names(levels)).toEqual(["words", "paragraph", "section", "document"]);
	expect(levels[1].places).toEqual(whole("text", "A1"));
});

test("leaves out steps that change nothing", () => {
	expect(names(levelsOf(doc, [words("short", 0, 3)]))).toEqual([
		"sentence",
		"section",
		"document",
	]);
	const plain = [para("a", "x"), para("b", "y")];
	expect(names(levelsOf(plain, whole("a")))).toEqual(["paragraph", "document"]);
	expect(names(levelsOf([para("a", "x")], whole("a")))).toEqual(["paragraph"]);
});

test("starts from the words that were chosen, and knows where it is", () => {
	const start = [words("text", 1, 2)];
	const levels = levelsOf(doc, whole("text"), start);
	expect(levels[0].places).toEqual(start);
	expect(levelIndex(levels, whole("text"))).toBe(2);
	expect(levelIndex(levels, start)).toBe(0);
	expect(levelIndex(levels, whole("intro"))).toBe(-1);
	// A sentence that is its whole block, given as the block.
	const all = levelsOf(doc, whole("short"), [words("short", 0, 1)]);
	expect(names(all)).toEqual(["words", "sentence", "section", "document"]);
	expect(levelIndex(all, whole("short"))).toBe(1);
});

test("does without what is gone", () => {
	expect(levelsOf(doc, whole("gone"))).toEqual([]);
	expect(levelsOf(doc, whole("image"), whole("gone"))[0].places).toEqual(
		whole("image"),
	);
});

test("compares places in any order", () => {
	const [a, b] = [words("text", 0, 1), cells("table", [0, 0], [1, 1])];
	expect(samePlaces([a, b], [b, a])).toBe(true);
	expect(samePlaces([b], [cells("table", [1, 1], [0, 0])])).toBe(true);
	expect(samePlaces([a], [a, b])).toBe(false);
	expect(samePlaces([a], whole("text"))).toBe(false);
});

test("quotes every part, and not too much of it", () => {
	const part = (quote: string): MarkPart => ({
		kind: "block",
		block: "x",
		quote,
	});
	expect(quoteOf([part(" a "), part(""), part("b")])).toBe("a\nb");
	expect(quoteOf([])).toBe("");
	expect(quoteOf([part("好".repeat(400))])).toBe(`${"好".repeat(300)}…`);
	expect(quoteOf([part(`a${"😀".repeat(200)}`)])).toBe(`a${"😀".repeat(149)}…`);
});
