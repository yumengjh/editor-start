import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown, parseWithMap, serializeWithMap } from "../markdown";
import type { Block } from "../model/types";
import { canonicalizeBlock } from "../versions/canonical";
import { applyRestorePlan } from "../versions/restore";
import {
	applySourceEdit,
	prepareSource,
	replaceSourceMarkdown,
	type SourceSnapshot,
	type SourceUpdate,
} from "./index";

type SourceEdit = { from: number; to: number; insert: string };
type Random = (limit: number) => number;

function canonicalSource(markdown: string): SourceSnapshot {
	const blocks = parseMarkdown(markdown);
	return prepareSource(blocks, serializeWithMap(blocks));
}

function rawSource(markdown: string): SourceSnapshot {
	const { blocks, ranges } = parseWithMap(markdown);
	return prepareSource(blocks, { markdown, ranges });
}

function offsetOf(markdown: string, fragment: string): number {
	const offset = markdown.indexOf(fragment);
	if (offset === -1) throw new Error(`Missing source fragment ${fragment}`);
	return offset;
}

function ids(blocks: readonly Block[]): string[] {
	return blocks.map((block) => block.id);
}

function expectApplied(
	previous: SourceSnapshot,
	update: SourceUpdate,
	markdown: string,
) {
	if (update.deferred) throw new Error("Expected the source edit to apply");
	expect(update.markdown).toBe(markdown);
	const restored = applyRestorePlan(previous.blocks, update.plan);
	expect(restored.map(canonicalizeBlock)).toEqual(
		parseMarkdown(markdown).map(canonicalizeBlock),
	);
	expect(restored.map(canonicalizeBlock)).toEqual(
		update.blocks.map(canonicalizeBlock),
	);
	const updatedIds = ids(update.blocks);
	expect(ids(restored)).toEqual(updatedIds);
	expect(new Set(updatedIds).size).toBe(updatedIds.length);
	expect(update.ranges).toEqual(
		parseWithMap(markdown).ranges.map(({ from, to }, i) => ({
			id: updatedIds[i],
			from,
			to,
		})),
	);

	const { from, to } = update.affected;
	expect(Number.isInteger(from) && Number.isInteger(to)).toBe(true);
	expect(from).toBeGreaterThanOrEqual(0);
	expect(to).toBeGreaterThanOrEqual(from);
	expect(to).toBeLessThanOrEqual(previous.blocks.length);
	const shift = update.blocks.length - previous.blocks.length;
	for (let i = 0; i < previous.blocks.length; i++) {
		if (i >= from && i < to) continue;
		const unchanged = update.blocks[i < from ? i : i + shift];
		expect(unchanged).toBe(previous.blocks[i]);
		expect(unchanged.id).toBe(previous.blocks[i].id);
	}
	return update;
}

function apply(previous: SourceSnapshot, edit: SourceEdit) {
	const { from, to, insert } = edit;
	const markdown =
		previous.markdown.slice(0, from) + insert + previous.markdown.slice(to);
	return expectApplied(previous, applySourceEdit(previous, edit), markdown);
}

function replace(previous: SourceSnapshot, fragment: string, insert: string) {
	const from = offsetOf(previous.markdown, fragment);
	return apply(previous, { from, to: from + fragment.length, insert });
}

function insertBefore(
	previous: SourceSnapshot,
	fragment: string,
	insert: string,
) {
	const from = offsetOf(previous.markdown, fragment);
	return apply(previous, { from, to: from, insert });
}

function randomFor(seed: number): Random {
	let state = Math.imul(seed, 0x9e37_79b9);
	return (limit: number) => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return Math.floor((state / 0x1_0000_0000) * limit);
	};
}

function randomSections(seed: number, random: Random) {
	const word = `${["amber", "fern", "lake", "石", "🌿"][random(5)]}${seed}`;
	const custom = JSON.stringify({
		props: { columns: [word], visible: true },
		content: [{ text: word }],
	});
	const sections = [
		`# Heading ${word}`,
		`Prose with **${word}**\nand *two lines*`,
		`- Bullet ${word}\n  - Nested bullet\n- Last bullet`,
		`9. Numbered ${word}\n   - Nested in order\n     - Deeper\n10. Last number`,
		`- [ ] Open ${word}\n- [x] Done`,
		`> A quote about ${word}\n> Another quote line`,
		`> [!TIP]\n> A callout about ${word}`,
		`\`\`\`js\nconst word = "${word}";\n\n// <!-- align: center -->\n\`\`\``,
		`| Name | Quantity |\n| :--- | ---: |\n| ${word} | **2** |`,
		"---",
		`![Photo of ${word}](/picture.png)`,
		`Styled ${word} <!-- align: right; line-height: 2 -->`,
		`\`\`\`block:kanban\n${custom}\n\`\`\``,
	];
	for (let i = sections.length - 1; i > 0; i--) {
		const j = random(i + 1);
		[sections[i], sections[j]] = [sections[j], sections[i]];
	}
	return sections
		.map((section, i) => `Section ${i + 1}\n\n${section}`)
		.join("\n\n");
}

function randomEdits(markdown: string, random: Random) {
	const snippets = [
		"word",
		"**bold**",
		"\n\nNew paragraph\n\n",
		"\n- New item\n",
	];
	const insertion = random(markdown.length + 1);
	const deletion = random(markdown.length);
	const replacement = random(markdown.length);
	const newline = markdown.indexOf("\n", random(markdown.length));
	return {
		insert: {
			from: insertion,
			to: insertion,
			insert: snippets[random(snippets.length)],
		},
		delete: {
			from: deletion,
			to: Math.min(markdown.length, deletion + 1 + random(55)),
			insert: "",
		},
		replace: {
			from: replacement,
			to: Math.min(markdown.length, replacement + 1 + random(55)),
			insert: snippets[random(snippets.length)],
		},
		"replace across lines": {
			from: Math.max(0, newline - 1 - random(12)),
			to: Math.min(markdown.length, newline + 2 + random(24)),
			insert: "\nEdited line\n",
		},
	};
}

describe("source edit properties", () => {
	for (let seed = 1; seed <= 32; seed++) {
		const random = randomFor(seed);
		const previous = canonicalSource(randomSections(seed, random));
		for (const [kind, edit] of Object.entries(
			randomEdits(previous.markdown, random),
		)) {
			it(`${kind} in generated document ${seed}`, () => {
				const initial = parseWithMap(previous.markdown);
				expect(previous.blocks.map(canonicalizeBlock)).toEqual(
					initial.blocks.map(canonicalizeBlock),
				);
				expect(previous.ranges).toEqual(
					initial.ranges.map(({ from, to }, i) => ({
						id: previous.blocks[i].id,
						from,
						to,
					})),
				);
				apply(previous, edit);
			});
		}
	}
});

describe("source edit identity", () => {
	it("keeps every existing ID when a block is inserted at the start", () => {
		const previous = canonicalSource("Alpha\n\nBeta\n\nGamma\n");
		const markdown = `# New heading\n\n${previous.markdown}`;
		const update = expectApplied(
			previous,
			replaceSourceMarkdown(previous, markdown),
			markdown,
		);
		expect(ids(update.blocks.slice(1))).toEqual(ids(previous.blocks));
		expect(ids(previous.blocks)).not.toContain(update.blocks[0].id);
	});

	it("keeps the adjacent paragraph IDs when inserting between them", () => {
		const previous = canonicalSource("Alpha\n\nBeta\n\nGamma\n\nDelta\n");
		const update = insertBefore(previous, "Gamma", "New paragraph\n\n");
		expect(ids(update.blocks.slice(0, 2))).toEqual(
			ids(previous.blocks.slice(0, 2)),
		);
		expect(ids(update.blocks.slice(3))).toEqual(ids(previous.blocks.slice(2)));
		expect(ids(previous.blocks)).not.toContain(update.blocks[2].id);
	});

	it("removes only the deleted paragraph ID", () => {
		const previous = canonicalSource("Alpha\n\nBeta\n\nGamma\n\nDelta\n");
		const update = replace(previous, "Beta\n\n", "");
		expect(ids(update.blocks)).toEqual(
			ids(previous.blocks).filter((_, i) => i !== 1),
		);
	});

	it("plans a minimal character insertion within a bounded block window", () => {
		const previous = canonicalSource(
			"First\n\nSecond\n\nThird\n\nAlpha beta\n\nFifth\n\nSixth\n\nSeventh\n",
		);
		const update = insertBefore(previous, "beta", "x");
		expect(ids(update.blocks)).toEqual(ids(previous.blocks));
		expect(update.affected.from).toBeGreaterThan(0);
		expect(update.affected.to).toBeLessThan(previous.blocks.length);
		expect(update.plan).toEqual([
			{
				kind: "insertText",
				id: previous.blocks[3].id,
				field: "text",
				at: 6,
				text: "x",
			},
		]);
	});

	it("plans an inline formatting edit on the existing paragraph", () => {
		const previous = canonicalSource("Before\n\nAlpha beta\n\nAfter\n");
		const update = replace(previous, "beta", "**beta**");
		expect(ids(update.blocks)).toEqual(ids(previous.blocks));
		expect(update.plan).toEqual([
			{
				kind: "mark",
				id: previous.blocks[1].id,
				field: "text",
				from: 6,
				to: 10,
				key: "bold",
				value: true,
			},
		]);
	});

	it("keeps the paragraph ID when adding a bullet marker", () => {
		const previous = canonicalSource(
			"Before\n\nConvert this paragraph\n\nAfter\n",
		);
		const update = insertBefore(previous, "Convert this paragraph", "- ");
		expect(ids(update.blocks)).toEqual(ids(previous.blocks));
		expect(update.blocks[1].type).toBe("bulleted");
	});

	it("keeps a numbered list's start and existing IDs after a middle insertion", () => {
		const previous = canonicalSource(
			"Before\n\n8. first\n9. second\n10. third\n\nAfter\n",
		);
		const update = insertBefore(previous, "9. second", "9. inserted\n");
		expect(ids(update.blocks.slice(0, 2))).toEqual(
			ids(previous.blocks.slice(0, 2)),
		);
		expect(ids(update.blocks.slice(3))).toEqual(ids(previous.blocks.slice(2)));
		expect(ids(previous.blocks)).not.toContain(update.blocks[2].id);
		expect(update.blocks.slice(1, 5).map((block) => block.props.start)).toEqual(
			[8, undefined, undefined, undefined],
		);
	});

	it("reparses a loose list when a nested item is outdented", () => {
		const previous = rawSource(
			"Before\n\n7. parent\n   - nested child\n\n     continuation\n   - sibling child\n\n8. last root\n\nAfter\n",
		);
		const update = replace(previous, "   - sibling child", "- sibling child");
		expect(ids(update.blocks)).toEqual(ids(previous.blocks));
		expect(
			update.blocks.slice(1, 5).map((block) => block.props.indent),
		).toEqual([0, 1, 0, 0]);
		expect(update.blocks[4].props.start).toBe(8);
	});
});

describe("source edit syntax boundaries", () => {
	it("opens a code fence and closes it from the resulting snapshot", () => {
		const statement = "let value = 1234567890";
		const previous = canonicalSource(`Before\n\n${statement}\n\nAfter\n`);
		const open = insertBefore(previous, "let value", "```js\n");
		expect(open.blocks.map((block) => block.type)).toEqual([
			"paragraph",
			"code",
		]);
		const closed = insertBefore(open, "\n\nAfter", "\n```");
		expect(closed.blocks.map((block) => block.type)).toEqual([
			"paragraph",
			"code",
			"paragraph",
		]);
		expect(closed.blocks[1].id).toBe(open.blocks[1].id);
		expect(closed.blocks[1].props.code).toBe(statement);
	});

	it("applies an unclosed fence over exactly 200 old blocks", () => {
		const paragraphs = Array.from({ length: 200 }, (_, i) => `Paragraph ${i}`);
		const previous = canonicalSource(["Before", ...paragraphs].join("\n\n"));
		const open = insertBefore(previous, "Paragraph 0", "```\n");
		expect(open.blocks.map((block) => block.type)).toEqual([
			"paragraph",
			"code",
		]);
	});

	it("defers an unclosed fence over 201 old blocks and retries from the last applied snapshot", () => {
		const paragraphs = Array.from({ length: 201 }, (_, i) => `Paragraph ${i}`);
		const previous = canonicalSource(["Before", ...paragraphs].join("\n\n"));
		const from = offsetOf(previous.markdown, "Paragraph 0");
		const insert = "```\n";
		const deferred = applySourceEdit(previous, { from, to: from, insert });
		expect(deferred.deferred).toBe(true);
		expect(deferred.markdown).toBe(
			previous.markdown.slice(0, from) + insert + previous.markdown.slice(from),
		);
		const markdown = deferred.markdown.replace(
			"Paragraph 0",
			"Paragraph 0\n```",
		);
		const closed = expectApplied(
			previous,
			replaceSourceMarkdown(previous, markdown),
			markdown,
		);
		expect(closed.blocks[1].type).toBe("code");
		expect(ids(closed.blocks.slice(2))).toEqual(ids(previous.blocks.slice(2)));
	});

	it("applies multiline edits at UTF-16 offsets in CRLF source", () => {
		const previous = rawSource("Before\r\n\r\n🌿 Leaf\r\n\r\nAfter\r\n");
		const update = insertBefore(previous, "\r\n\r\nAfter", "\r\n\r\nInserted");
		expect(ids(update.blocks.slice(0, 2))).toEqual(
			ids(previous.blocks.slice(0, 2)),
		);
		expect(update.blocks[3].id).toBe(previous.blocks[2].id);
	});

	const structures = [
		["task", "- [ ] open\n- [x] done", "[ ] open", "[x] open"],
		["quote", "> First line\n> Second line", "Second line", "Updated quote"],
		["callout", "> [!TIP]\n> Read this", "[!TIP]", "[!WARNING]"],
		["code literal", "```js\nx <!-- align: center -->\n```", "center", "right"],
		[
			"table",
			"| Left | Right |\n| :--- | ---: |\n| a | b |",
			"| a | b |",
			"| a | **b** |\n| c | d |",
		],
		["divider", "---", "---\n\n", ""],
		["image", "![alt text](/picture.png)", "/picture.png", "/replacement.png"],
		[
			"block style",
			"Styled <!-- align: right; line-height: 2 -->",
			"align: right",
			"align: center",
		],
		[
			"custom fenced JSON",
			'```block:kanban\n{"props":{"columns":3}}\n```',
			'"columns": 3',
			'"columns": 4',
		],
	];
	for (const [name, structure, fragment, insert] of structures) {
		it(`reparses an edit to ${name}`, () => {
			const previous = canonicalSource(`Before\n\n${structure}\n\nAfter\n`);
			const update = replace(previous, fragment, insert);
			expect(update.blocks[0].id).toBe(previous.blocks[0].id);
			expect(update.blocks.at(-1)?.id).toBe(previous.blocks.at(-1)?.id);
		});
	}
});
