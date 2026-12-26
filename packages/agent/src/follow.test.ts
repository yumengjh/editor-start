import { expect, test } from "vitest";
import { follow, isLost } from "./follow";
import {
	aroundOf,
	blockQuote,
	cellsText,
	gridOf,
	partsOf,
	quoteOf,
} from "./places";
import { hasText, splitsPair, textOf } from "./text";
import type { DocBlock, Mark, MarkPart, Place } from "./types";

const para = (id: string, text: string): DocBlock => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const table = (id: string, rows: string[][]): DocBlock => ({
	id,
	type: "table",
	props: { rows: rows.map((row) => row.map((text) => [{ text }])) },
});
const markOf = (doc: DocBlock[], ...places: Place[]): Mark => ({
	id: "m",
	no: 1,
	parts: partsOf(doc, places),
	by: "me",
	at: 0,
});
/** A mark on these words of a block. */
function on(doc: DocBlock[], id: string, words: string) {
	const block = doc.find((one) => one.id === id) as DocBlock;
	const from = textOf(block).indexOf(words);
	const to = from + words.length;
	return markOf(doc, { kind: "text", block: id, from, to });
}
const cell = (block: string, row: number, col: number): Place => ({
	kind: "cells",
	block,
	from: [row, col],
	to: [row, col],
});
/** The only part of a mark, after the document went through these. */
function through(mark: Mark, ...docs: DocBlock[][]): MarkPart {
	let marks = [mark];
	for (let i = 1; i < docs.length; i++)
		marks = follow(marks, docs[i - 1], docs[i]);
	return marks[0].parts[0];
}

const [a, b, c] = [
	para("a", "第一段。"),
	para("b", "他说天气很好，我们出去吧。"),
	para("c", "最后一段。"),
];
const doc = [a, b, c];
const nice = on(doc, "b", "天气很好");
/** The document with another text in the middle. */
const say = (text: string) => [a, para("b", text), c];

test("moves with what is written before it", () => {
	expect(through(nice, doc, say("昨天他说天气很好，我们出去吧。"))).toEqual({
		kind: "text",
		block: "b",
		from: 4,
		to: 8,
		quote: "天气很好",
		around: ["昨天他说", "，我们出去吧。"],
	});
	expect(through(nice, doc, say("天气很好，我们出去吧。"))).toMatchObject({
		from: 0,
		to: 4,
		around: ["", "，我们出去吧。"],
	});
});

test("has what is written in it, not what is written at its edges", () => {
	const inside = through(nice, doc, say("他说天气真的很好，我们出去吧。"));
	expect(inside).toMatchObject({ from: 2, to: 8, quote: "天气真的很好" });
	for (const text of [
		"他说今天天气很好，我们出去吧。",
		"他说天气很好啊，我们出去吧。",
	])
		expect(through(nice, doc, say(text))).toMatchObject({ quote: "天气很好" });
	expect(through(nice, doc, say("他说天气好，我们出去吧。"))).toMatchObject({
		quote: "天气好",
	});
});

test("of equal letters, takes away the one outside", () => {
	const [before, after] = [[para("x", "aab")], [para("x", "ab")]];
	const mark = markOf(before, { kind: "text", block: "x", from: 1, to: 3 });
	expect(through(mark, before, after)).toMatchObject({
		from: 0,
		to: 2,
		quote: "ab",
	});
	// Both begin with the same half.
	const faces = [para("x", "😀😁")];
	const second = markOf(faces, { kind: "text", block: "x", from: 2, to: 4 });
	expect(through(second, faces, [para("x", "😁")])).toMatchObject({
		from: 0,
		to: 2,
		quote: "😁",
	});
});

test("is lost when an end was written over, and back when that is undone", () => {
	const after = say("他讲天很好，我们出去吧。");
	const lost = through(nice, doc, after);
	expect(lost).toMatchObject({ lost: true, block: "b", quote: "天气很好" });
	expect(through(nice, doc, after, say("他讲天很好。"), after, doc)).toEqual(
		nice.parts[0],
	);
});

test("deleted letter by letter, it still knows what it was", () => {
	const texts = ["天气很好", "天气很", "天气", "天", ""].map((words) =>
		say(`他说${words}，我们出去吧。`),
	);
	const last = through(nice, doc, ...texts);
	expect(last).toMatchObject({ lost: true, was: "天气很好" });
	expect(quoteOf([last])).toBe("天气很好");
	// Undone at once, or in the same steps.
	expect(through(nice, doc, ...texts, doc)).toEqual(nice.parts[0]);
	expect(through(nice, doc, ...texts, ...[...texts].reverse())).toEqual(
		nice.parts[0],
	);
	// What is written in it after that is part of it.
	expect(
		through(nice, doc, texts[2], say("他说天热气，我们出去吧。")),
	).not.toHaveProperty("was");
});

test("is lost when its words were deleted, though there are equal ones", () => {
	const twice = say("好的，今天好的。");
	const mark = markOf(twice, { kind: "text", block: "b", from: 5, to: 7 });
	const lost = through(mark, twice, say("好的，今天。"));
	expect(lost).toMatchObject({ lost: true, quote: "好的", from: 5, to: 5 });
	expect(through(mark, twice, say("好的，今天。"), twice)).toEqual(
		mark.parts[0],
	);
});

test("finds its words in a rewritten block, if they are there once", () => {
	expect(through(nice, doc, say("昨天，天气很好！走"))).toMatchObject({
		from: 3,
		to: 7,
	});
	expect(
		through(nice, doc, say("昨天，天气很好！也许天气很好？")),
	).toMatchObject({ lost: true });
	// Of two, the one with the same words before it.
	expect(
		through(nice, doc, say("昨天，天气很好！但他说天气很好？")),
	).toMatchObject({ from: 11, to: 15 });
});

test("goes with its words when a block is split", () => {
	const split = [a, para("b", "他说"), para("n", "天气很好，我们出去吧。"), c];
	expect(through(nice, doc, split)).toMatchObject({
		block: "n",
		from: 0,
		to: 4,
		around: ["", "，我们出去吧。"],
	});
	expect(through(nice, doc, split, doc)).toEqual(nice.parts[0]);
	const torn = [a, para("b", "他说天气"), para("n", "很好，我们出去吧。"), c];
	expect(through(nice, doc, torn)).toMatchObject({ lost: true, block: "b" });
});

test("goes with its words when blocks are joined", () => {
	const joined = [para("a", "第一段。他说天气很好，我们出去吧。"), c];
	expect(through(nice, doc, joined)).toMatchObject({
		block: "a",
		from: 6,
		to: 10,
	});
	// A short one that was its whole block.
	const short = [a, para("b", "好"), c];
	expect(
		through(on(short, "b", "好"), short, [para("a", "第一段。好"), c]),
	).toMatchObject({ block: "a", from: 4, to: 5 });
});

test("follows a block that was moved, or has another id", () => {
	expect(follow([nice], doc, [b, a, c])[0]).toBe(nice);
	const renamed = doc.map((block) => ({ ...block, id: `${block.id}2` }));
	expect(through(nice, doc, renamed)).toEqual({
		...nice.parts[0],
		block: "b2",
	});
});

test("comes along when it is cut and pasted", () => {
	const mark = on(doc, "b", "天气很好，我们出去");
	const cut = say("他说吧。");
	const pasted = [a, cut[1], para("c", "最后天气很好，我们出去一段。")];
	expect(through(mark, doc, cut)).toMatchObject({ lost: true, block: "b" });
	expect(through(mark, doc, cut, pasted)).toEqual({
		kind: "text",
		block: "c",
		from: 2,
		to: 11,
		quote: "天气很好，我们出去",
		around: ["最后", "一段。"],
	});
	// Pasted twice at once: which one is it?
	const twice = [a, cut[1], para("d", "天气很好，我们出去"), pasted[2]];
	expect(through(mark, doc, cut, twice)).toMatchObject({ lost: true });
});

test("a short word written somewhere else is not the lost one", () => {
	const mark = on(doc, "b", "天气");
	const without = say("他说很好，我们出去吧。");
	expect(
		through(mark, doc, without, [a, without[1], para("c", "最后天气一段。")]),
	).toMatchObject({ lost: true });
});

test("does not go to an equal block when its own is deleted", () => {
	const text = "说好了的事情不要改。";
	const same = [a, para("x", text), c, para("y", text)];
	const mark = on(same, "y", text);
	const lost = through(mark, same, same.slice(0, 3));
	// Shown at the end of the one before it.
	expect(lost).toMatchObject({ lost: true, block: "c", from: 5, to: 5 });
	expect(through(mark, same, same.slice(0, 3), same)).toEqual(mark.parts[0]);
});

test("a block is lost without its id, and back with it", () => {
	const mark = markOf(doc, { kind: "block", block: "a" });
	const quote = "第一段。";
	expect(through(mark, doc, [b, c])).toMatchObject({
		lost: true,
		block: "b",
		quote,
	});
	// The one it is shown at can go too.
	expect(through(mark, doc, [b, c], [c])).toMatchObject({ block: "c", quote });
	expect(through(mark, doc, [b, c], [c], [])).toMatchObject({ lost: true });
	expect(through(mark, doc, [b, c], [c], [], doc)).toEqual(mark.parts[0]);
	expect(through(mark, doc, [para("a", "第一。"), b, c])).toEqual({
		kind: "block",
		block: "a",
		quote: "第一。",
	});
});

test("a mark is lost when all of its parts are", () => {
	const mark = markOf(
		doc,
		{ kind: "block", block: "a" },
		{ kind: "block", block: "c" },
	);
	const [one] = follow([mark], doc, [b, c]);
	expect(isLost(one)).toBe(false);
	expect(one.parts[1]).toBe(mark.parts[1]);
	const [both] = follow([one], [b, c], [b]);
	expect(isLost(both)).toBe(true);
	expect(both.parts).toHaveLength(2);
});

const grid = [
	["name", "price"],
	["tea", "3"],
	["milk", "3"],
];
const tables = (rows: string[][], id = "t") => [a, table(id, rows)];
const priced = tables(grid);
const milk = markOf(priced, cell("t", 2, 1));

test("a cell goes with its row and column", () => {
	const added = [grid[0], ["", ""], ...grid.slice(1)];
	expect(through(milk, priced, tables(added))).toMatchObject({ from: [3, 1] });
	const wider = grid.map((row) => ["", ...row]);
	expect(through(milk, priced, tables(wider))).toMatchObject({
		from: [2, 2],
		to: [2, 2],
	});
	// Both cost the same: it is the row that tells them apart.
	const swapped = tables([grid[0], grid[2], grid[1]]);
	expect(through(milk, priced, swapped)).toMatchObject({ from: [1, 1] });
	const turned = tables(grid.map(([name, price]) => [price, name]));
	expect(through(milk, priced, turned)).toMatchObject({
		from: [2, 0],
		quote: "3",
	});
});

test("a cell can be written in, and emptied", () => {
	const paid = (text: string) => tables([grid[0], grid[1], ["milk", text]]);
	expect(through(milk, priced, paid("4"))).toEqual({
		...milk.parts[0],
		quote: "4",
	});
	expect(through(milk, priced, paid(""))).toEqual({
		...milk.parts[0],
		quote: "",
	});
});

test("a cell is lost with its row, and is no other one", () => {
	const without = tables(grid.slice(0, 2));
	const lost = through(milk, priced, without);
	expect(lost).toMatchObject({
		lost: true,
		block: "t",
		from: [1, 1],
		quote: "3",
	});
	expect(through(milk, priced, without, priced)).toEqual(milk.parts[0]);
	const rows = markOf(priced, {
		kind: "cells",
		block: "t",
		from: [1, 0],
		to: [2, 1],
	});
	// What is left of several is still marked.
	expect(through(rows, priced, without)).toMatchObject({
		from: [1, 0],
		to: [1, 1],
		quote: "tea\t3",
	});
});

test("a cell goes with a table that has another id", () => {
	expect(through(milk, priced, tables(grid, "u"))).toEqual({
		...milk.parts[0],
		block: "u",
	});
	expect(through(milk, priced, [a], tables(grid, "u"))).toEqual({
		...milk.parts[0],
		block: "u",
	});
	expect(through(milk, priced, [a])).toMatchObject({
		lost: true,
		block: "a",
		from: [0, 0],
	});
});

test("reads marks that were stored", () => {
	const marks = [nice, milk];
	const both = [...doc, priced[1]];
	expect(follow(marks, [], both)).toBe(marks);
	const [moved] = follow([nice], [], say("听他说天气很好，我们出去吧。"));
	expect(moved.parts[0]).toMatchObject({ from: 3, to: 7 });
	expect(isLost(follow([nice], [], [a, c])[0])).toBe(true);
});

test("gives back the same when nothing about the marks changed", () => {
	const marks = [nice, markOf(doc, { kind: "block", block: "a" })];
	expect(follow(marks, doc, doc)).toBe(marks);
	expect(follow(marks, doc, [...doc])).toBe(marks);
	expect(follow(marks, doc, [a, b, para("c", "别的。")])).toBe(marks);
	const bold = [{ text: textOf(b), marks: { bold: true } }];
	const styled = { ...b, content: bold };
	expect(follow(marks, doc, [a, styled, c])).toBe(marks);
	const next = follow(marks, doc, [para("a", "第二段。"), b, c]);
	expect(next[0]).toBe(nice);
	expect(next[1]).not.toBe(marks[1]);
	const none: Mark[] = [];
	expect(follow(none, doc, [a])).toBe(none);
});

test("does not read blocks that did not change", () => {
	const unread = (id: string): DocBlock => ({
		id,
		type: "paragraph",
		props: {},
		get content(): never {
			throw new Error("read");
		},
	});
	const [lost] = follow([nice], doc, [a, c]);
	const marks = [
		nice,
		markOf(doc, { kind: "block", block: "a" }),
		{ ...lost, parts: [{ ...lost.parts[0], block: "a" }] },
	];
	const [top, middle] = [unread("a"), unread("b")];
	const before = [top, middle, para("c", "最后")];
	expect(follow(marks, before, [top, middle, para("c", "最后一")])).toBe(marks);
});

/* ------------------------------------------------------------------ */
/* At random                                                           */
/* ------------------------------------------------------------------ */

/** Mulberry32: the same numbers for the same seed. */
function randomOf(seed: number) {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Few letters, so that there are many equal words. */
const LETTERS = ["a", "b", "好", "。", " ", "😀", "\n", "好天气真不错啊"];

/** What is wrong with a part in a document. */
function wrongWith(part: MarkPart, blocks: DocBlock[]): string | undefined {
	const block = blocks.find((one) => one.id === part.block);
	if (!block) return blocks.length || !part.lost ? "no block" : undefined;
	if (part.kind === "block")
		return part.lost || part.quote === blockQuote(block) ? undefined : "quote";
	if (part.kind === "cells") {
		if (part.lost) return undefined;
		const cells = gridOf(block);
		if (!cells) return "no table";
		const { from, to } = part;
		if (from[0] > to[0] || from[1] > to[1]) return "order";
		if (to[0] >= cells.length || to[1] >= cells[0].length) return "outside";
		return cellsText(cells, from, to) === part.quote ? undefined : "quote";
	}
	const text = textOf(block);
	const { from, to } = part;
	if (from < 0 || from > to || to > text.length) return "outside";
	if (splitsPair(text, from) || splitsPair(text, to)) return "half a character";
	if (!part.quote) return "no quote";
	if (part.lost) return undefined;
	if (text.slice(from, to) !== part.quote) return "quote";
	return String(aroundOf(text, from, to)) === String(part.around)
		? undefined
		: "around";
}

function play(seed: number, steps: number) {
	const random = randomOf(seed);
	const below = (n: number) => Math.floor(random() * n);
	const one = <T>(list: readonly T[]): T => list[below(list.length)];
	let ids = 0;
	const id = () => `b${++ids}`;
	const words = (most: number) =>
		Array.from({ length: below(most) }, () => one(LETTERS)).join("");
	const rowsOf = (block: DocBlock) => gridOf(block) ?? [];
	const boundary = (text: string) => {
		const at = below(text.length + 1);
		return splitsPair(text, at) ? at - 1 : at;
	};
	const range = (text: string) =>
		[boundary(text), boundary(text)].sort((x, y) => x - y);
	const written = (block: DocBlock, text: string): DocBlock =>
		block.type === "code"
			? { ...block, props: { code: text } }
			: { ...block, content: [{ text }] };
	const fresh = (): DocBlock => {
		const kind = random();
		if (kind < 0.15)
			return table(
				id(),
				[0, 1, 2].map(() => [0, 1, 2].map(() => one(["", "a", "b", "好"]))),
			);
		if (kind < 0.25) return { id: id(), type: "image", props: {} };
		if (kind < 0.35)
			return { id: id(), type: "code", props: { code: words(9) } };
		return para(id(), words(8));
	};
	const editCells = (block: DocBlock): DocBlock => {
		const rows = rowsOf(block).map((row) => [...row]);
		if (!rows.length) return block;
		const width = rows[0].length;
		const row = below(rows.length);
		const col = below(width);
		const how = below(6);
		if (how === 0) rows.splice(row, 0, Array(width).fill(""));
		else if (how === 1) rows.splice(row, 1);
		else if (how === 2) for (const cells of rows) cells.splice(col, 0, "");
		else if (how === 3) for (const cells of rows) cells.splice(col, 1);
		else if (how === 4)
			rows.splice(below(rows.length), 0, ...rows.splice(row, 1));
		else rows[row][col] = words(3);
		return table(block.id, rows);
	};
	const edit = (from: DocBlock[]): DocBlock[] => {
		const next = [...from];
		const how = below(12);
		if (!next.length || how === 0) {
			next.splice(below(next.length + 1), 0, fresh());
			return next;
		}
		const at = below(next.length);
		const block = next[at];
		const text = textOf(block);
		if (how === 1) next.splice(at, 1);
		else if (how === 2) {
			next.splice(at, 1);
			next.splice(below(next.length + 1), 0, block);
		} else if (how === 3) next[at] = { ...block, id: id() };
		else if (block.type === "table") next[at] = editCells(block);
		else if (!hasText(block)) return next;
		else if (how <= 5) {
			const point = boundary(text);
			next[at] = written(
				block,
				text.slice(0, point) + words(4) + text.slice(point),
			);
		} else if (how <= 7) {
			const [x, y] = range(text);
			const typed = how === 7 ? words(3) : "";
			next[at] = written(block, text.slice(0, x) + typed + text.slice(y));
		} else if (how <= 9) {
			const point = boundary(text);
			next.splice(
				at,
				1,
				written(block, text.slice(0, point)),
				para(id(), text.slice(point)),
			);
		} else if (at && hasText(next[at - 1])) {
			const above = next[at - 1];
			next.splice(at - 1, 2, written(above, textOf(above) + text));
		}
		return next;
	};

	let blocks = Array.from({ length: 6 }, fresh);
	let marks = Array.from({ length: 6 }, (_, no): Mark => {
		const block = one(blocks);
		let place: Place = { kind: "block", block: block.id };
		if (block.type === "table" && random() < 0.8)
			place = {
				kind: "cells",
				block: block.id,
				from: [below(3), below(3)],
				to: [below(3), below(3)],
			};
		else if (hasText(block)) {
			const [from, to] = range(textOf(block));
			place = { kind: "text", block: block.id, from, to };
		}
		return { ...markOf(blocks, place), id: `m${no}`, no };
	});
	const history: DocBlock[][] = [];
	let lost = 0;

	for (let step = 0; step < steps; step++) {
		const fail = (what: string, ...about: unknown[]): never => {
			throw new Error(
				`seed ${seed}, step ${step}: ${what} ${JSON.stringify(about)}`,
			);
		};
		const check = (list: Mark[], where: DocBlock[]) => {
			if (list.map((mark) => mark.no).join() !== "0,1,2,3,4,5")
				fail("a mark is missing", list);
			for (const { parts } of list) {
				const wrong = parts.length === 1 ? wrongWith(parts[0], where) : "parts";
				if (wrong) fail(wrong, parts, where);
			}
		};
		const undone = random() < 0.25 ? history.pop() : undefined;
		const next = undone ?? edit(blocks);
		if (!undone) history.push(blocks);
		const followed = follow(marks, blocks, next);
		check(followed, next);
		const back = follow(followed, next, blocks);
		check(back, blocks);
		marks.forEach((mark, i) => {
			const [was, now] = [mark.parts[0], followed[i].parts[0]];
			if (mark !== followed[i] && JSON.stringify(was) === JSON.stringify(now))
				fail("a new object for the same", was);
			if (was.lost || !now.lost) return;
			lost++;
			if (JSON.stringify(back[i].parts[0]) !== JSON.stringify(was))
				fail("not back after undoing", was, now, back[i].parts[0]);
		});
		if (follow(followed, next, [...next]) !== followed)
			fail("a new array for the same");
		// Stored and read again.
		const read = follow(followed, [], next);
		check(read, next);
		followed.forEach((mark, i) => {
			if (!mark.parts[0].lost && read[i] !== mark)
				fail("reading changed it", mark, read[i]);
		});
		blocks = next;
		marks = followed;
	}
	return lost;
}

test("whatever is done to a document, no mark is gone or wrong", () => {
	let lost = 0;
	for (let seed = 1; seed <= 400; seed++) lost += play(seed, 40);
	// Otherwise it did not try much.
	expect(lost).toBeGreaterThan(100);
});
