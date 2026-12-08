import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import { textOf } from "../model/inline";
import { createBlock } from "../model/schema";
import type { Block } from "../model/types";
import {
	backspaceAtStart,
	deleteBlocks,
	dragGroup,
	indent,
	insertBelow,
	insertBlock,
	insertBlocksAt,
	moveBy,
	moveGroup,
	setBlocksType,
	splitBlock,
	turnInto,
} from "./commands";
import { EditorStore } from "./store";

const make = (md: string) => new EditorStore(parseMarkdown(md));
const texts = (s: EditorStore) =>
	s.state.blocks.map((b) => [b.type, textOf(b.content)]);

describe("editing commands", () => {
	it("splits a paragraph at the caret and merges it back", () => {
		const s = make("hello world\n");
		const id = s.state.blocks[0].id;
		splitBlock(s, id, 5, 5);
		expect(texts(s)).toEqual([
			["paragraph", "hello"],
			["paragraph", " world"],
		]);
		backspaceAtStart(s, s.state.blocks[1].id);
		expect(texts(s)).toEqual([["paragraph", "hello world"]]);
	});

	it("continues lists on Enter and leaves them on an empty item", () => {
		const s = make("- one\n");
		const id = s.state.blocks[0].id;
		splitBlock(s, id, 3, 3);
		expect(s.state.blocks.map((b) => b.type)).toEqual(["bulleted", "bulleted"]);
		splitBlock(s, s.state.blocks[1].id, 0, 0);
		expect(s.state.blocks.map((b) => b.type)).toEqual([
			"bulleted",
			"paragraph",
		]);
	});

	it("headings split into a paragraph", () => {
		const s = make("# Title\n");
		splitBlock(s, s.state.blocks[0].id, 5, 5);
		expect(s.state.blocks.map((b) => b.type)).toEqual(["heading", "paragraph"]);
	});

	it("backspace at the start of a styled block turns it into a paragraph first", () => {
		const s = make("> quote\n");
		backspaceAtStart(s, s.state.blocks[0].id);
		expect(texts(s)).toEqual([["paragraph", "quote"]]);
	});

	it("indents list items under a previous item only", () => {
		const s = make("- a\n- b\n");
		const [a, b] = s.state.blocks;
		indent(s, a.id, 1);
		expect(s.get(a.id)?.props.indent).toBe(0);
		indent(s, b.id, 1);
		indent(s, b.id, 1);
		expect(s.get(b.id)?.props.indent).toBe(1);
		expect(s.state.markdown).toBe("- a\n  - b\n");
	});

	it("turns code into text and back", () => {
		const s = make("plain\n");
		const id = s.state.blocks[0].id;
		turnInto(s, id, "code");
		expect(s.get(id)?.props.code).toBe("plain");
		turnInto(s, id, "paragraph");
		expect(textOf(s.get(id)?.content)).toBe("plain");
	});

	it("moves and deletes blocks", () => {
		const s = make("a\n\nb\n\nc\n");
		const [a, , c] = s.state.blocks;
		moveBy(s, [c.id], -1);
		expect(texts(s).map((t) => t[1])).toEqual(["a", "c", "b"]);
		deleteBlocks(s, [a.id]);
		expect(texts(s).map((t) => t[1])).toEqual(["c", "b"]);
	});

	it("pastes multiple blocks into the middle of a line", () => {
		const s = make("startend\n");
		const id = s.state.blocks[0].id;
		insertBlocksAt(s, id, 5, 5, parseMarkdown("one\n\n- two\n"));
		expect(texts(s)).toEqual([
			["paragraph", "startone"],
			["bulleted", "twoend"],
		]);
	});
});

describe("toolbar commands", () => {
	it("converts the active block and toggles back to a paragraph", () => {
		const s = make("text\n");
		const id = s.state.blocks[0].id;
		s.setActive(id);
		setBlocksType(s, "heading", { level: 2 });
		expect(s.get(id)?.props.level).toBe(2);
		setBlocksType(s, "heading", { level: 2 });
		expect(s.get(id)?.type).toBe("paragraph");
	});

	it("converts every selected block at once", () => {
		const s = make("a\n\nb\n\nc\n");
		const [a, b] = s.state.blocks;
		s.select([a.id, b.id]);
		setBlocksType(s, "bulleted");
		expect(s.state.blocks.map((x) => x.type)).toEqual([
			"bulleted",
			"bulleted",
			"paragraph",
		]);
		expect(s.state.markdown).toBe("- a\n- b\n\nc\n");
	});

	it("uses the last edited block after focus leaves the editor", () => {
		const s = make("a\n\nb\n");
		const b = s.state.blocks[1];
		s.setActive(b.id);
		s.setActive(null);
		insertBlock(s, "divider");
		expect(s.state.blocks.map((x) => x.type)).toEqual([
			"paragraph",
			"paragraph",
			"divider",
			"paragraph",
		]);
	});

	it("replaces an empty paragraph when inserting", () => {
		const s = make("a\n");
		const empty = createBlock("paragraph");
		s.insertAfter(null, [empty]);
		s.setActive(empty.id);
		insertBlock(s, "table");
		expect(s.state.blocks.map((x) => x.type)).toEqual(["paragraph", "table"]);
	});
});

describe("history and source sync", () => {
	it("coalesces typing and undoes / redoes", () => {
		const s = make("a\n");
		const id = s.state.blocks[0].id;
		s.update(id, (b) => ({ ...b, content: [{ text: "ab" }] }), {
			coalesce: "t",
		});
		s.update(id, (b) => ({ ...b, content: [{ text: "abc" }] }), {
			coalesce: "t",
		});
		s.splice(1, 0, [createBlock("divider")]);
		s.undo();
		expect(s.state.blocks).toHaveLength(1);
		s.undo();
		expect(textOf(s.state.blocks[0].content)).toBe("a");
		s.redo();
		expect(textOf(s.state.blocks[0].content)).toBe("abc");
		expect(s.state.canRedo).toBe(true);
	});

	it("keeps block ids stable when editing the source", () => {
		const s = make("# A\n\npara\n");
		const ids = s.state.blocks.map((b) => b.id);
		s.setFromSource("# A!\n\npara two\n\n- new\n");
		expect(s.state.blocks.slice(0, 2).map((b) => b.id)).toEqual(ids);
		expect(s.state.markdown).toBe("# A!\n\npara two\n\n- new\n");
		expect(s.state.ranges.map((r) => r.from)).toEqual([0, 2, 4]);
	});
});

describe("block groups", () => {
	const b = (id: string, type: string, indent = 0) =>
		({
			id,
			type,
			content: [{ text: id }],
			props: indent ? { indent } : {},
		}) as Block;

	it("drags a list item together with its children and re-levels on drop", () => {
		const store = new EditorStore([
			b("a", "bulleted"),
			b("a1", "bulleted", 1),
			b("a2", "bulleted", 2),
			b("p", "paragraph"),
			b("c", "bulleted"),
		]);
		expect(dragGroup(store, "a")).toEqual([0, 2]);
		// Move the "a" subtree after "c" (position 2 among the remaining p, c).
		moveGroup(store, 0, 2, 2);
		expect(
			store.state.blocks.map((x) => `${x.id}:${x.props.indent ?? 0}`),
		).toEqual(["p:0", "c:0", "a:0", "a1:1", "a2:2"]);
	});

	it("clamps a nested item moved to the top and children left behind", () => {
		const store = new EditorStore([
			b("a", "bulleted"),
			b("a1", "bulleted", 1),
			b("a2", "bulleted", 1),
		]);
		moveGroup(store, 1, 1, 0);
		expect(
			store.state.blocks.map((x) => `${x.id}:${x.props.indent ?? 0}`),
		).toEqual(["a1:0", "a:0", "a2:1"]);
		moveGroup(store, 1, 1, 0);
		expect(store.state.blocks.map((x) => x.id)).toEqual(["a", "a1", "a2"]);
	});

	it("adds a block below a subtree", () => {
		const store = new EditorStore([
			b("a", "bulleted"),
			b("a1", "bulleted", 1),
			b("p", "paragraph"),
		]);
		insertBelow(store, "a", "heading", { level: 2 });
		expect(store.state.blocks.map((x) => x.type)).toEqual([
			"bulleted",
			"bulleted",
			"heading",
			"paragraph",
		]);
	});
});
