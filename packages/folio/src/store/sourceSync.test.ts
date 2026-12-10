import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, parseWithMap, serializeWithMap } from "../markdown";
import { createBlock } from "../model/schema";
import type { Block } from "../model/types";
import type { SourceEdit } from "../source";
import { canonicalizeBlock } from "../versions/canonical";
import { EditorStore } from "./store";

function applyEdits(markdown: string, edits: readonly SourceEdit[]): string {
	for (const { from, to, insert } of edits) {
		expect(from).toBeGreaterThanOrEqual(0);
		expect(to).toBeGreaterThanOrEqual(from);
		expect(to).toBeLessThanOrEqual(markdown.length);
		markdown = markdown.slice(0, from) + insert + markdown.slice(to);
	}
	return markdown;
}

function viewOf(store: EditorStore) {
	let markdown = store.getSourceMarkdown();
	let version = store.getSourceVersion();
	let typing = false;
	let reloads = 0;
	store.subscribeSource(() => {
		if (typing) return;
		const edits = store.sourceChangesSince(version);
		if (edits === null) reloads++;
		markdown =
			edits === null ? store.getSourceMarkdown() : applyEdits(markdown, edits);
		version = store.getSourceVersion();
	});
	return {
		get markdown() {
			return markdown;
		},
		get version() {
			return version;
		},
		get reloads() {
			return reloads;
		},
		edit(edits: readonly SourceEdit[]) {
			typing = true;
			try {
				const next = store.applySourceEdits(version, edits);
				if (next === null)
					throw new Error("Source editor unexpectedly fell behind");
				markdown = applyEdits(markdown, edits);
				version = next;
			} finally {
				typing = false;
			}
		},
	};
}

function checkBlocks(store: EditorStore, markdown: string) {
	const parsed = parseWithMap(markdown);
	const { blocks } = store.state;
	expect(blocks.map(canonicalizeBlock)).toEqual(
		(parsed.blocks.length ? parsed.blocks : [createBlock("paragraph")]).map(
			canonicalizeBlock,
		),
	);
}

function paragraph(text: string): Block {
	return createBlock("paragraph", {}, [{ text }]);
}

function random(seed: number) {
	let state = seed;
	return (limit: number) => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return Math.floor((state / 0x1_0000_0000) * limit);
	};
}

describe("incremental source synchronization", () => {
	it("checks the base version before touching edits or publishing a change", () => {
		const store = new EditorStore([paragraph("🌿 leaf")]);
		const version = store.getSourceVersion();
		const notices: number[] = [];
		store.subscribeChanges(() => notices.push(store.getSourceVersion()));
		const edits = [
			{ from: 2, to: 2, insert: "🌱" },
			{ from: 5, to: 9, insert: "bud" },
		];
		const next = store.applySourceEdits(version, edits);
		expect(notices).toEqual([next]);
		expect(store.getSourceMarkdown()).toBe("🌿🌱 bud\n");
		expect(
			applyEdits("🌿 leaf\n", store.sourceChangesSince(version) ?? []),
		).toBe("🌿🌱 bud\n");
		const revision = store.state.revision;
		expect(
			store.applySourceEdits(version, [{ from: -1, to: 0, insert: "x" }]),
		).toBeNull();
		expect(
			store.applySourceEdits(next as number, [
				{ from: 5, to: 8, insert: "bud" },
			]),
		).toBe(next);
		expect(store.state.revision).toBe(revision);
		expect(store.sourceChangesSince(next as number)).toEqual([]);
	});

	it("reloads after load and preserves incremental remote edits and undo", () => {
		const store = new EditorStore(parseMarkdown("# Before\n\nFirst\n\nLast"));
		const view = viewOf(store);
		const loadedFrom = view.version;
		store.load(parseMarkdown("# After\n\nFirst\n\nLast"));
		expect(store.sourceChangesSince(loadedFrom)).toBeNull();
		expect(view.reloads).toBe(1);
		const [, first, last] = store.state.blocks;
		store.updateProps(first.id, { align: "center" });
		store.applyRemote([
			{ id: last.id, block: { ...last, content: [{ text: "Remote" }] } },
		]);
		expect(view.markdown).toBe(
			"# After\n\nFirst <!-- align: center -->\n\nRemote\n",
		);
		store.undo();
		expect(view.markdown).toBe("# After\n\nFirst\n\nRemote\n");
		store.redo();
		expect(view.markdown).toBe(store.getSourceMarkdown());
		expect(view.reloads).toBe(1);
		expect(store.sourceChangesSince(loadedFrom + 1)).toBeNull();
	});

	it("carries an unclosed long fence as exact text across edits, then commits once closed", () => {
		const store = new EditorStore(
			Array.from({ length: 220 }, (_, i) => paragraph(`Line ${i}`)),
		);
		const view = viewOf(store);
		const before = store.state.blocks;
		const original = view.markdown;
		view.edit([{ from: 0, to: 0, insert: "```js\n" }]);
		expect(store.state.blocks).toBe(before);
		expect(store.getMarkdown()).toBe(original);
		expect(store.getSourceMarkdown()).toBe(view.markdown);
		view.edit([{ from: 6, to: 6, insert: "// " }]);
		expect(store.getSourceMarkdown()).toBe(view.markdown);
		view.edit([{ from: 18, to: 18, insert: "\n```\n" }]);
		expect(store.getMarkdown()).toBe(view.markdown);
		checkBlocks(store, view.markdown);
		expect(store.state.blocks.at(-1)).toBe(before.at(-1));
		store.undo();
		expect(view.markdown).toBe(original);
		expect(view.reloads).toBe(0);
	});

	it("keeps the empty placeholder and accepts subsequent source and block edits", () => {
		const store = new EditorStore([]);
		const view = viewOf(store);
		view.edit([{ from: 0, to: 0, insert: "\r\n\n" }]);
		expect(store.getRanges()).toEqual([]);
		expect(store.getLineCount()).toBe(2);
		view.edit([
			{ from: 0, to: 3, insert: "one" },
			{ from: 3, to: 3, insert: " two" },
		]);
		checkBlocks(store, "one two");
		view.edit([{ from: 0, to: 7, insert: "" }]);
		checkBlocks(store, "");
		store.update(store.state.blocks[0].id, (block) => ({
			...block,
			content: [{ text: "new" }],
		}));
		expect(view.markdown).toBe("new\n");
		expect(view.reloads).toBe(0);
	});

	it("keeps the legacy textarea in sync when it and the incremental editor take turns", () => {
		const store = new EditorStore(parseMarkdown("- item\n- next"));
		const view = viewOf(store);
		store.setFromSource("* item\n* next\n", "source", {
			from: 0,
			to: 8,
			insert: "* item\n*",
		});
		expect(view.markdown).toBe("* item\n* next\n");
		view.edit([{ from: 2, to: 6, insert: "new" }]);
		store.updateProps(store.state.blocks[1].id, { align: "right" });
		expect(view.markdown).toBe("- new\n- next <!-- align: right -->\n");
		expect(view.reloads).toBe(0);
	});

	it("splices neighboring separators and renumbers a joined list run", () => {
		const store = new EditorStore(
			parseMarkdown(
				"3. first\n4. second\n\nPivot\n\n1. third\n2. fourth\n\nEnd",
			),
		);
		const view = viewOf(store);
		const pivot = store.state.blocks[2];
		store.remove([pivot.id]);
		expect(view.markdown).toBe(
			"3. first\n4. second\n5. third\n6. fourth\n\nEnd\n",
		);
		checkBlocks(store, view.markdown);
		store.undo();
		expect(view.markdown).toBe(
			"3. first\n4. second\n\nPivot\n\n1. third\n2. fourth\n\nEnd\n",
		);
		store.update(pivot.id, (block) => ({
			...block,
			type: "bulleted",
			props: {},
		}));
		expect(view.markdown).toBe(
			"3. first\n4. second\n\n- Pivot\n\n1. third\n2. fourth\n\nEnd\n",
		);
		expect(view.reloads).toBe(0);
	});

	it("keeps source keystrokes in one history step with exact draft whitespace", () => {
		const store = new EditorStore(parseMarkdown("- leaf\n\nTail"));
		const view = viewOf(store);
		view.edit([{ from: 6, to: 6, insert: "🌿" }]);
		view.edit([{ from: 8, to: 8, insert: " " }]);
		expect(view.markdown).toBe("- leaf🌿 \n\nTail\n");
		checkBlocks(store, view.markdown);
		store.undo();
		expect(view.markdown).toBe("- leaf\n\nTail\n");
		expect(store.state.canUndo).toBe(false);
		expect(view.reloads).toBe(0);
	});

	it("replays edits exactly across generated documents, block changes and history", () => {
		const sections = [
			"# Heading",
			"A **bold** 🪴 paragraph",
			"3. One\n   - Child\n4. Two",
			"- [ ] Task\n- [x] Done",
			"> Quote",
			"```js\nconst x = 1\n```",
			"| a | b |\n| --- | --- |\n| x | y |",
			"![Photo](/a.png)",
		];
		for (let seed = 1; seed <= 24; seed++) {
			const pick = random(seed);
			const input = Array.from(
				{ length: 8 },
				(_, index) =>
					`Paragraph ${index} 🪴\n\n${sections[pick(sections.length)]}\n\nSeparator ${index}`,
			).join("\n\n");
			const store = new EditorStore(parseMarkdown(input));
			const view = viewOf(store);
			for (let step = 0; step < 48; step++) {
				const candidates = store.state.blocks.flatMap((block, index) =>
					block.type === "paragraph" &&
					block.content?.[0]?.text.startsWith("Paragraph ")
						? [index]
						: [],
				);
				const index = candidates[pick(candidates.length)];
				const block = store.state.blocks[index];
				const command = step % 8;
				if (command % 2 === 0) {
					const line = store.getRanges()[index].from;
					const start = view.markdown
						.split("\n")
						.slice(0, line)
						.reduce((offset, value) => offset + value.length + 1, 0);
					const offset = start + "Paragraph ".length;
					const to =
						offset +
						((view.markdown.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1);
					const insert = ["word", "🌿", "x\n\nNew\n\n", "0"][pick(4)];
					view.edit([{ from: offset, to, insert }]);
				} else if (command === 1) {
					store.splice(index, 0, [paragraph("Inserted")]);
				} else if (command === 3) {
					store.updateProps(block.id, { align: pick(2) ? "center" : "right" });
				} else if (command === 5) {
					store.remove([
						store.state.blocks.find(
							(entry) => entry.content?.[0]?.text === "Inserted",
						)?.id ?? "missing",
					]);
				} else {
					store.undo();
					expect(view.markdown).toBe(store.getSourceMarkdown());
					checkBlocks(store, view.markdown);
					store.redo();
				}
				expect(view.markdown, `seed ${seed}, step ${step}`).toBe(
					store.getSourceMarkdown(),
				);
				checkBlocks(store, view.markdown);
				if (command % 2 === 1) {
					const canonical = serializeWithMap(store.state.blocks);
					expect(view.markdown, `seed ${seed}, step ${step}`).toBe(
						canonical.markdown,
					);
					expect(store.getRanges()).toEqual(canonical.ranges);
				}
			}
			expect(view.reloads).toBe(0);
		}
	});
});
