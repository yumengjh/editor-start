import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, serializeWithMap } from "../markdown";
import {
	int,
	mutateBlock,
	pick,
	type Random,
	random,
	randomBlock,
	randomDoc,
	randomEdit,
} from "../markdown/fixtures";
import { textOf } from "../model/inline";
import { createBlock, newId } from "../model/schema";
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
	startSizeOf,
	turnInto,
} from "./commands";
import { type EditorChange, type EditorState, EditorStore } from "./store";
import { createWatcher } from "./watch";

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

	it("goes on in the size of the text where a list item is ended", () => {
		const big = '<span style="font-size: 24px">big</span>';
		const s = make(`- [ ] small ${big}\n`);
		const sizeOf = (i: number) => startSizeOf(s, s.state.blocks[i]);
		splitBlock(s, s.state.blocks[0].id, 9, 9);
		expect(sizeOf(1)).toBe("24px");
		// Not while there is text, which has its own.
		expect(sizeOf(0)).toBeUndefined();
		// Nor once the list is left.
		splitBlock(s, s.state.blocks[1].id, 0, 0);
		expect(s.state.blocks[1].type).toBe("paragraph");
		expect(sizeOf(1)).toBeUndefined();

		// The line opened above goes by the text below it.
		splitBlock(s, s.state.blocks[0].id, 0, 0);
		expect(sizeOf(0)).toBeUndefined();
		const other = make(`- ${big}\n`);
		splitBlock(other, other.state.blocks[0].id, 0, 0);
		expect(startSizeOf(other, other.state.blocks[0])).toBe("24px");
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
		expect(s.getMarkdown()).toBe("- a\n  - b\n");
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
		expect(s.getMarkdown()).toBe("- a\n- b\n\nc\n");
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
		expect(s.getMarkdown()).toBe("# A!\n\npara two\n\n- new\n");
		expect(s.getRanges().map((r) => r.from)).toEqual([0, 2, 4]);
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

/** One random change through the store's own API. */
function randomStoreEdit(r: Random, s: EditorStore) {
	const blocks = s.state.blocks;
	const target = pick(r, blocks);
	const p = r();
	if (p < 0.3) s.update(target.id, (b) => mutateBlock(r, b), { coalesce: "t" });
	else if (p < 0.35) s.update(target.id, (b) => ({ ...b, id: newId() }));
	else if (p < 0.4) s.updateProps(target.id, { indent: int(r, 3) });
	else if (p < 0.5)
		s.splice(int(r, blocks.length + 1), int(r, 2), [randomBlock(r)]);
	else if (p < 0.55) s.insertAfter(target.id, [randomBlock(r), randomBlock(r)]);
	else if (p < 0.62 && blocks.length > 1) s.remove([target.id]);
	else if (p < 0.7) s.move([target.id], int(r, blocks.length + 1));
	else if (p < 0.8) s.commit(randomEdit(r, blocks));
	else if (p < 0.88) s.undo();
	else if (p < 0.95) s.redo();
	else if (p < 0.97) s.load(randomDoc(r, 1 + int(r, 6)));
	else s.select([target.id]);
}

describe("incremental store", () => {
	const lineCount = (markdown: string) => markdown.split("\n").length - 1;
	const check = (s: EditorStore) => {
		const blocks = s.state.blocks;
		const expected = serializeWithMap(blocks);
		// Before getMarkdown(): counted without generating the Markdown.
		expect(s.getLineCount()).toBe(lineCount(expected.markdown));
		expect(s.getMarkdown()).toBe(expected.markdown);
		expect(s.getRanges()).toEqual(expected.ranges);
		expect(s.getLineCount()).toBe(lineCount(expected.markdown));
		blocks.forEach((b, i) => {
			expect(s.indexOf(b.id)).toBe(i);
			expect(s.get(b.id)).toBe(b);
			expect(s.rangeOf(b.id)).toEqual(expected.ranges[i]);
		});
		expect(s.indexOf("missing")).toBe(-1);
		expect(s.get("missing")).toBeUndefined();
	};

	it("counts deferred line changes across splices, updates and undo", () => {
		const store = new EditorStore(
			parseMarkdown("# A\n\n- first\n- second\n\nEnd\n"),
		);
		expect(store.getLineCount()).toBe(6);
		store.splice(1, 0, parseMarkdown("New paragraph\n"));
		const { id } = store.state.blocks[3];
		store.update(id, (block) => ({ ...block, type: "paragraph" }));
		store.splice(0, 1, []);
		store.undo();
		expect(store.getLineCount()).toBe(9);
		store.redo();
		expect(store.getLineCount()).toBe(7);
	});

	it("keeps Markdown, ranges and lookups in step with random edits", () => {
		for (let seed = 1; seed <= 15; seed++) {
			const r = random(seed);
			const s = new EditorStore(randomDoc(r, 25));
			for (let step = 0; step < 80; step++) {
				randomStoreEdit(r, s);
				// Skip some reads so the cache also catches up over several commits.
				if (r() < 0.5) check(s);
			}
			check(s);
		}
	});

	it("keeps the text typed in the source editor until the next change", () => {
		const s = make("- a\n");
		s.setFromSource("* a\n* b\n");
		expect(s.getMarkdown()).toBe("* a\n* b\n");
		expect(s.getLineCount()).toBe(2);
		expect(s.getRanges().map((r) => [r.from, r.to])).toEqual([
			[0, 0],
			[1, 1],
		]);
		const [a, b] = s.state.blocks;
		expect(s.rangeOf(b.id)).toEqual({ id: b.id, from: 1, to: 1 });
		s.update(a.id, (x) => ({ ...x, content: [{ text: "x" }] }));
		expect(s.getMarkdown()).toBe("- x\n- b\n");
		// Undo serializes the restored blocks again, so the typed "*" is normalized.
		s.undo();
		expect(s.getMarkdown()).toBe("- a\n- b\n");
	});

	it("counts lines of an emptied source like the text itself", () => {
		const s = make("a\n");
		s.setFromSource("\n\n");
		expect(s.getMarkdown()).toBe("\n\n");
		expect(s.getLineCount()).toBe(2);
		expect(s.state.blocks).toHaveLength(1);
		expect(s.rangeOf(s.state.blocks[0].id)).toBeUndefined();
	});

	it("reports each document change with its origin and touched blocks", () => {
		const s = make("a\n\nb\n");
		const changes: EditorChange[] = [];
		s.subscribeChanges((c) => changes.push(c));
		const [a, b] = s.state.blocks;
		const created = createBlock("paragraph");
		s.update(a.id, (x) => ({ ...x, content: [{ text: "A" }] }));
		s.splice(1, 1, [created]);
		s.remove([a.id]);
		s.undo();
		s.redo();
		s.commit([...s.state.blocks]);
		s.setFromSource("x\n");
		s.load([createBlock("paragraph")]);
		expect(changes).toEqual([
			{ revision: 1, origin: "edit", blockIds: [a.id] },
			{ revision: 2, origin: "edit", blockIds: [b.id, created.id] },
			{ revision: 3, origin: "edit", blockIds: [a.id] },
			{ revision: 4, origin: "undo" },
			{ revision: 5, origin: "redo" },
			{ revision: 6, origin: "edit" },
			{ revision: 7, origin: "source" },
			{ revision: 8, origin: "load" },
		]);
		// Selection, focus and settings are not document changes.
		const id = s.state.blocks[0].id;
		s.select([id]);
		s.setActive(id);
		s.setSettings({ outline: false });
		expect(changes).toHaveLength(8);
	});

	it("notifies only the blocks whose selection or focus changed", () => {
		const s = make("a\n\nb\n\nc\n\nd\n");
		const [a, b, c, d] = s.state.blocks;
		let calls: string[] = [];
		const offs = [a, b, c, d].map((x) =>
			s.subscribeBlock(x.id, () => calls.push(x.id)),
		);
		const take = () => {
			const out = calls.sort();
			calls = [];
			return out;
		};
		s.select([a.id, b.id]);
		expect(take()).toEqual([a.id, b.id].sort());
		s.selectRange(b.id, c.id);
		expect(take()).toEqual([a.id, c.id].sort());
		expect([a, b, c, d].map((x) => s.isSelected(x.id))).toEqual([
			false,
			true,
			true,
			false,
		]);
		s.clearSelection();
		expect(take()).toEqual([b.id, c.id].sort());
		s.setActive(d.id);
		expect(take()).toEqual([d.id]);
		s.setActive(a.id);
		expect(take()).toEqual([a.id, d.id].sort());
		expect(s.isActive(a.id)).toBe(true);
		// Typing changes the document, not the selection or focus.
		s.update(a.id, (x) => ({ ...x, content: [{ text: "ab" }] }));
		expect(take()).toEqual([]);
		offs[3]();
		s.setActive(d.id);
		expect(take()).toEqual([a.id]);
	});

	it("answers isSelected for large selections", () => {
		const s = new EditorStore(randomDoc(random(3), 40));
		const ids = s.state.blocks.map((b) => b.id);
		s.select(ids.slice(5, 30));
		expect(ids.map((id) => s.isSelected(id))).toEqual(
			ids.map((_, i) => i >= 5 && i < 30),
		);
	});

	it("notifies keyed watchers only when a key they read changes", () => {
		const s = make("a\n");
		let seen: string[] = [];
		const watch = (name: string, selector: (st: EditorState) => unknown) => {
			const w = createWatcher(() => {
				seen.push(name);
				s.watchers.read(s.state, selector, w);
			});
			s.watchers.read(s.state, selector, w);
			return s.watchers.add(w);
		};
		watch("typewriter", (st) => st.settings.typewriter);
		watch("blocks", (st) => st.blocks.length);
		const offAll = watch("all", (st) => st);
		const take = () => {
			const out = seen.sort();
			seen = [];
			return out;
		};
		const id = s.state.blocks[0].id;
		s.update(id, (b) => ({ ...b, content: [{ text: "ab" }] }));
		expect(take()).toEqual(["all", "blocks"]);
		s.setSettings({ typewriter: true });
		expect(take()).toEqual(["all", "typewriter"]);
		s.setSlash(null);
		expect(take()).toEqual([]);
		offAll();
		s.setActive(id);
		expect(take()).toEqual([]);
	});
});

describe("a quiet undo", () => {
	it("shows what came back, also where no caret was noted", () => {
		const store = new EditorStore(parseMarkdown("one\n\ntwo\n\nthree"));
		const seen: string[] = [];
		store.registerBlockScroller((id) => seen.push(id) > 0);
		const { id } = store.state.blocks[1];
		store.update(id, (b) => ({ ...b, content: [{ text: "2" }] }));
		expect(store.caret).toBeNull();
		store.undo(true);
		store.redo(true);
		expect(seen).toEqual([id, id]);
	});
});
