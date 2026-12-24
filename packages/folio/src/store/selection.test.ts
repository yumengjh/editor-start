import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import { textOf } from "../model/inline";
import { createBlock } from "../model/schema";
import {
	deleteSelectedBlocks,
	selectedBlocks,
	targetBlockIds,
} from "./commands";
import { EditorStore } from "./store";

const make = (md: string) => new EditorStore(parseMarkdown(md));
const texts = (s: EditorStore) => s.state.blocks.map((b) => textOf(b.content));

describe("block selection as a range", () => {
	it("stores only the two ends, even for the whole document", () => {
		const blocks = Array.from({ length: 100_000 }, (_, i) =>
			createBlock("paragraph", {}, [{ text: `line ${i}` }]),
		);
		const s = new EditorStore(blocks);
		s.selectAllBlocks();
		expect(s.state.selection).toEqual({
			kind: "blocks",
			anchor: blocks[0].id,
			focus: blocks[99_999].id,
		});
		expect(s.selectedCount()).toBe(100_000);
		expect(s.isSelected(blocks[54_321].id)).toBe(true);
		expect(s.blockRange()).toEqual({ start: 0, end: 99_999 });
	});

	it("keeps select(ids) working: the range covers the given blocks", () => {
		const s = make("a\n\nb\n\nc\n\nd\n");
		const [a, b, c, d] = s.state.blocks;
		s.select([c.id, b.id]);
		expect(s.selectedIds()).toEqual([b.id, c.id]);
		expect([a, b, c, d].map((x) => s.isSelected(x.id))).toEqual([
			false,
			true,
			true,
			false,
		]);
		s.select([]);
		expect(s.state.selection).toBeNull();
		s.selectBlocks(d.id, b.id);
		expect(selectedBlocks(s).map((x) => x.id)).toEqual([b.id, c.id, d.id]);
		expect(targetBlockIds(s)).toEqual([b.id, c.id, d.id]);
	});

	it("deletes the selected range and clears the selection", () => {
		const s = make("a\n\nb\n\nc\n\nd\n");
		const [, b, c] = s.state.blocks;
		s.selectBlocks(b.id, c.id);
		deleteSelectedBlocks(s);
		expect(texts(s)).toEqual(["a", "d"]);
		expect(s.state.selection).toBeNull();
		s.selectAllBlocks();
		deleteSelectedBlocks(s);
		expect(texts(s)).toEqual([""]);
	});

	it("drops a selection whose end block is removed", () => {
		const s = make("a\n\nb\n\nc\n");
		const [a, , c] = s.state.blocks;
		s.selectBlocks(a.id, c.id);
		s.remove([c.id]);
		expect(s.state.selection).toBeNull();
	});
});

describe("cross-block text selection", () => {
	it("orders the ends and clamps offsets to the text", () => {
		const s = make("hello\n\nworld\n\nagain\n");
		const [a, , c] = s.state.blocks;
		expect(
			s.selectText({ blockId: c.id, offset: 99 }, { blockId: a.id, offset: 2 }),
		).toBe(true);
		expect(s.state.selection).toEqual({
			kind: "text",
			anchor: { blockId: c.id, offset: 5 },
			focus: { blockId: a.id, offset: 2 },
		});
		expect(s.textRange()).toMatchObject({
			start: { blockId: a.id, offset: 2 },
			end: { blockId: c.id, offset: 5 },
			startIndex: 0,
			endIndex: 2,
			backward: true,
		});
		expect(s.selectionBounds()).toEqual({ start: 0, end: 2 });
		// Text selections are not block selections.
		expect(s.isSelected(a.id)).toBe(false);
		expect(targetBlockIds(s)).toHaveLength(3);
	});

	it("leaves a range inside one block to the browser", () => {
		const s = make("hello\n\nworld\n");
		const [a] = s.state.blocks;
		expect(
			s.selectText({ blockId: a.id, offset: 1 }, { blockId: a.id, offset: 3 }),
		).toBe(false);
		expect(s.state.selection).toBeNull();
	});

	it("is cleared by undo and by loading a document", () => {
		const s = make("hello\n\nworld\n");
		const [a, b] = s.state.blocks;
		s.update(a.id, (x) => ({ ...x, content: [{ text: "hey" }] }));
		s.selectText({ blockId: a.id, offset: 1 }, { blockId: b.id, offset: 3 });
		s.undo();
		expect(s.state.selection).toBeNull();
		s.selectText({ blockId: a.id, offset: 1 }, { blockId: b.id, offset: 3 });
		s.load(parseMarkdown("x\n"));
		expect(s.state.selection).toBeNull();
	});
});

describe("undo and what was selected", () => {
	it("keeps whole blocks selected, as they were before the change", () => {
		const s = make("a\n\nb\n\nc\n");
		const [a, b] = s.state.blocks;
		s.select([a.id]);
		s.move([a.id], 3);
		s.select([b.id]);
		s.undo();
		expect(s.selectedIds()).toEqual([a.id]);
		s.redo();
		expect(s.selectedIds()).toEqual([b.id]);
	});

	it("lets go of blocks that are no longer there", () => {
		const s = make("a\n");
		const added = createBlock("paragraph", {}, [{ text: "b" }]);
		s.insertAfter(null, [added]);
		s.select([added.id]);
		s.undo();
		expect(s.state.selection).toBeNull();
	});

	it("redo leads to the change, not to where the caret has gone", () => {
		const s = make("a\n\nb\n");
		const [a, b] = s.state.blocks;
		const seen: unknown[] = [];
		for (const { id } of [a, b])
			s.registerFocus(id, (position) => {
				seen.push([id, position]);
				return true;
			});
		s.caret = { blockId: a.id, position: 1 };
		s.update(a.id, (x) => ({ ...x, content: [{ text: "ax" }] }));
		s.caret = { blockId: b.id, position: 0 };
		s.undo();
		s.flushFocus();
		s.redo();
		s.flushFocus();
		expect(seen).toEqual([
			[a.id, 1],
			[a.id, 1],
		]);
	});
});

describe("undo grouping", () => {
	it("transact() makes several commits one undo step", () => {
		const s = make("a\n\nb\n");
		s.transact(() => {
			s.insertAfter(null, [createBlock("paragraph", {}, [{ text: "c" }])]);
			s.insertAfter(null, [createBlock("paragraph", {}, [{ text: "d" }])]);
		});
		expect(texts(s)).toEqual(["a", "b", "c", "d"]);
		s.undo();
		expect(texts(s)).toEqual(["a", "b"]);
	});

	it("joinNext merges the next commit with that key however late it comes", () => {
		const s = make("abc\n\ndef\n");
		const [a] = s.state.blocks;
		const realNow = Date.now;
		let now = realNow();
		Date.now = () => now;
		try {
			s.update(a.id, (x) => ({ ...x, content: [{ text: "a" }] }), {
				joinNext: `text:${a.id}`,
			});
			now += 10_000; // a long IME composition
			s.update(a.id, (x) => ({ ...x, content: [{ text: "a你好" }] }), {
				coalesce: `text:${a.id}`,
			});
			now += 10_000; // a later edit is a step of its own again
			s.update(a.id, (x) => ({ ...x, content: [{ text: "a你好!" }] }), {
				coalesce: `text:${a.id}`,
			});
		} finally {
			Date.now = realNow;
		}
		s.undo();
		expect(texts(s)).toEqual(["a你好", "def"]);
		s.undo();
		expect(texts(s)).toEqual(["abc", "def"]);
	});
});
