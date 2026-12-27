import { describe, expect, it } from "vitest";
import "../../blocks/schemas";
import { parseMarkdown, serializeMarkdown } from "../../markdown";
import { textOf } from "../../model/inline";
import type { Block } from "../../model/types";
import type { OrderedTextRange, TextPoint } from "../../store/selection";
import {
	applyRangeMarks,
	deleteTextRange,
	firstCovered,
	holderOf,
	rangeState,
	rangeText,
	sliceTextRange,
	toggleRangeMark,
} from "./model";

const doc = (md: string) => parseMarkdown(md);

function range(
	blocks: Block[],
	start: [number, number],
	end: [number, number],
): OrderedTextRange {
	const point = ([i, offset]: [number, number]): TextPoint => ({
		blockId: blocks[i].id,
		offset,
	});
	return {
		start: point(start),
		end: point(end),
		startIndex: start[0],
		endIndex: end[0],
		backward: false,
	};
}

function apply(blocks: Block[], edit: ReturnType<typeof deleteTextRange>) {
	return blocks
		.slice(0, edit.index)
		.concat(edit.blocks, blocks.slice(edit.index + edit.count));
}

describe("deleteTextRange", () => {
	it("keeps the start block, drops the middle and merges the end remainder", () => {
		const blocks = doc("0123456789\n\nabcdefghij\n\nABCDEFGHIJ\n\nklm\n");
		const edit = deleteTextRange(blocks, range(blocks, [0, 4], [2, 3]));
		const next = apply(blocks, edit);
		expect(next.map((b) => textOf(b.content))).toEqual(["0123DEFGHIJ", "klm"]);
		expect(next[0].id).toBe(blocks[0].id);
		expect(edit.caret).toEqual({ blockId: blocks[0].id, offset: 4 });
		expect(edit.runs).toBe(next[0].content);
	});

	it("keeps the start block's type and the remainder's marks", () => {
		const blocks = doc("# Title here\n\nsome **bold** text\n");
		const edit = deleteTextRange(blocks, range(blocks, [0, 5], [1, 6]));
		const next = apply(blocks, edit);
		expect(serializeMarkdown(next)).toBe("# Title**old** text\n");
	});

	it("removes non-text blocks inside and at the ends of the range", () => {
		const blocks = doc("abc\n\n---\n\ndef\n\n---\n");
		// Start in text, end on the trailing divider (selected whole).
		let edit = deleteTextRange(blocks, range(blocks, [0, 1], [3, 0]));
		expect(apply(blocks, edit).map((b) => b.type)).toEqual(["paragraph"]);
		expect(textOf(edit.blocks[0].content)).toBe("a");
		// Start on a divider: the end block keeps its remainder and id.
		edit = deleteTextRange(blocks, range(blocks, [1, 0], [2, 1]));
		const next = apply(blocks, edit);
		expect(next.map((b) => b.type)).toEqual([
			"paragraph",
			"paragraph",
			"divider",
		]);
		expect(next[1].id).toBe(blocks[2].id);
		expect(textOf(next[1].content)).toBe("ef");
		expect(edit.caret).toEqual({ blockId: blocks[2].id, offset: 0 });
	});

	it("replaces a range of only non-text blocks with an empty paragraph", () => {
		const blocks = doc("---\n\n---\n");
		const edit = deleteTextRange(blocks, range(blocks, [0, 0], [1, 0]));
		expect(edit.blocks).toHaveLength(1);
		expect(edit.blocks[0].type).toBe("paragraph");
		expect(edit.caret.blockId).toBe(edit.blocks[0].id);
	});
});

describe("holderOf", () => {
	it("is the start in a text block, else the end", () => {
		const blocks = doc("---\n\nabc\n");
		expect(holderOf(blocks, range(blocks, [0, 0], [1, 2]))).toEqual({
			blockId: blocks[1].id,
			offset: 2,
		});
		const both = doc("---\n\n---\n");
		expect(holderOf(both, range(both, [0, 0], [1, 0]))).toBeNull();
	});
});

describe("clipboard slices", () => {
	it("cuts the first and last blocks and keeps the middle whole", () => {
		const blocks = doc("# 0123456789\n\nabc *def*\n\n- ABCDEFGHIJ\n");
		const r = range(blocks, [0, 7], [2, 2]);
		const slice = sliceTextRange(blocks, r);
		expect(serializeMarkdown(slice)).toBe("# 789\n\nabc *def*\n\n- AB\n");
		expect(slice[1]).toEqual(blocks[1]);
		expect(slice[1]).not.toBe(blocks[1]);
		expect(rangeText(blocks, r)).toBe("789\n\nabc def\n\nAB");
	});
});

describe("marks over a range", () => {
	it("toggles a mark on when any selected character lacks it, off when all have it", () => {
		const blocks = doc("ab **cd**\n\n**ef** gh\n");
		const r = range(blocks, [0, 3], [1, 2]);
		expect(rangeState(blocks, r).marks.bold).toBe(true);
		const off = toggleRangeMark(blocks, r, "bold");
		expect(off).not.toBeNull();
		expect(serializeMarkdown(off ?? [])).toBe("ab cd\n\nef gh\n");
		const wider = range(blocks, [0, 0], [1, 2]);
		expect(rangeState(blocks, wider).marks.bold).toBe(false);
		const on = toggleRangeMark(blocks, wider, "bold");
		expect(serializeMarkdown(on ?? [])).toBe("**ab cd**\n\n**ef** gh\n");
	});

	it("clears every mark with applyRangeMarks(null) and skips unchanged blocks", () => {
		const blocks = doc("*ab* cd\n\n---\n\nef `gh`\n");
		const r = range(blocks, [0, 0], [2, 7]);
		const next = applyRangeMarks(blocks, r, null);
		expect(next?.[1]).toBe(blocks[1]);
		expect(serializeMarkdown(next ?? [])).toBe("ab cd\n\n---\n\nef gh\n");
		expect(applyRangeMarks(next ?? [], r, null)).toBeNull();
	});
});

describe("rangeState", () => {
	it("tells what all of the text has, past blocks without any", () => {
		const blocks = doc("**ab**\n\n---\n\n***cd***\n\n**e**f\n");
		const over = (to: number, end: number) =>
			rangeState(blocks, range(blocks, [0, 0], [to, end])).marks;
		expect(over(2, 2)).toMatchObject({ bold: true, italic: false });
		expect(over(3, 1)).toMatchObject({ bold: true });
		expect(over(3, 2)).toMatchObject({ bold: false });
	});

	it("finds no text in a divider", () => {
		const blocks = doc("---\n\nab\n");
		expect(firstCovered(blocks, range(blocks, [0, 0], [0, 0]))).toBeNull();
		expect(firstCovered(blocks, range(blocks, [0, 0], [1, 2]))).toBe(blocks[1]);
	});
});
