import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { parseMarkdown } from "../markdown";
import { fromText } from "../model/inline";
import type { Block } from "../model/types";
import { canonicalizeBlock } from "../versions/canonical";
import { applyRestorePlan } from "../versions/restore";
import { reconcileSourceBlocks, type SourceBlockReconciliation } from "./align";

function expectRestores(
	before: readonly Block[],
	parsed: readonly Block[],
	result: SourceBlockReconciliation,
	preceding: readonly Block[] = [],
	following: readonly Block[] = [],
): void {
	expect(result.blocks.map(canonicalizeBlock)).toEqual(
		parsed.map(canonicalizeBlock),
	);
	expect(
		applyRestorePlan([...preceding, ...before, ...following], result.plan),
	).toEqual([...preceding, ...result.blocks, ...following]);
}

function paragraph(id: string, text: string): Block {
	return { id, type: "paragraph", props: {}, content: fromText(text) };
}

describe("source block alignment", () => {
	it("reserves unchanged spans before matching duplicate content", () => {
		const before = parseMarkdown("Same\n\nSame");
		const parsed = parseMarkdown("Same\n\nSame\n\nSame");
		const result = reconcileSourceBlocks(
			before,
			parsed,
			[
				{ before: 0, after: 1 },
				{ before: 1, after: 2 },
			],
			undefined,
		);

		expect(result.blocks[0]).toBe(parsed[0]);
		expect(result.blocks[1]).toBe(before[0]);
		expect(result.blocks[2]).toBe(before[1]);
		expectRestores(before, parsed, result);
	});

	it("preserves an anchored duplicate whose list context changes", () => {
		const before = parseMarkdown("3. First\n4. Same\n5. Same");
		const parsed = parseMarkdown("4. Same\n5. Same");
		const result = reconcileSourceBlocks(
			before,
			parsed,
			[
				{ before: 1, after: 0 },
				{ before: 2, after: 1 },
			],
			undefined,
		);

		expect(result.blocks[0].id).toBe(before[1].id);
		expect(result.blocks[1]).toBe(before[2]);
		expect(result.plan).toEqual([
			{ kind: "deleteBlocks", ids: [before[0].id] },
			{
				kind: "setProps",
				id: before[1].id,
				patch: { start: 4 },
				remove: [],
			},
		]);
		expectRestores(before, parsed, result);
	});

	it("plans the necessary move and uses the real predecessor", () => {
		const before = parseMarkdown("A\n\nB\n\nC\n\nD");
		const parsed = parseMarkdown("New\n\nB\n\nC\n\nA\n\nD");
		const [head, predecessor, suffix] = parseMarkdown("Head\n\nPrior\n\nLater");
		const result = reconcileSourceBlocks(before, parsed, [], predecessor);

		for (const [index, oldIndex] of [1, 2, 0, 3].entries()) {
			expect(result.blocks[index + 1]).toBe(before[oldIndex]);
		}
		expect(result.plan).toEqual([
			{ kind: "insertBlocks", after: predecessor.id, blocks: [parsed[0]] },
			{ kind: "moveBlocks", ids: [before[0].id], after: before[2].id },
		]);
		expectRestores(before, parsed, result, [head, predecessor], [suffix]);
	});

	it("uses similarity to choose ordered matches of the same type", () => {
		const before = parseMarkdown("Alpha draft\n\nBeta draft");
		const parsed = parseMarkdown(
			"New entry\n\nAlpha draft v2\n\nBeta draft v2",
		);
		const result = reconcileSourceBlocks(before, parsed, [], undefined);

		expect(result.blocks.map((block) => block.id)).toEqual([
			parsed[0].id,
			before[0].id,
			before[1].id,
		]);
		expectRestores(before, parsed, result);
	});

	it("keeps identities for clear type conversions with the same text", () => {
		const before = parseMarkdown("A list item\n\n## A heading");
		const parsed = parseMarkdown("- A list item\n\nA heading");
		const result = reconcileSourceBlocks(before, parsed, [], undefined);

		expect(result.blocks.map((block) => block.id)).toEqual(
			before.map((block) => block.id),
		);
		expect(result.plan.filter((op) => op.kind === "setType")).toEqual([
			{ kind: "setType", type: "bulleted", id: before[0].id },
			{ kind: "setType", type: "paragraph", id: before[1].id },
		]);
		expectRestores(before, parsed, result);
	});

	it("retains identity after a full rewrite in a one-to-one gap", () => {
		const before = parseMarkdown("Start\n\nabyss\n\nEnd");
		const parsed = parseMarkdown("Start\n\nxylophone\n\nEnd");
		const result = reconcileSourceBlocks(before, parsed, [], undefined);

		expect(result.blocks[1].id).toBe(before[1].id);
		expectRestores(before, parsed, result);
	});

	it("keeps the first identity when a block splits or two blocks merge", () => {
		const whole = parseMarkdown("A much longer second part");
		const parts = parseMarkdown("A\n\nmuch longer second part");
		const split = reconcileSourceBlocks(whole, parts, [], undefined);
		const merged = reconcileSourceBlocks(parts, whole, [], undefined);

		expect(split.blocks.map((block) => block.id)).toEqual([
			whole[0].id,
			parts[1].id,
		]);
		expect(merged.blocks[0].id).toBe(parts[0].id);
		expectRestores(whole, parts, split);
		expectRestores(parts, whole, merged);
	});

	it("uses granular text and mark operations on a retained block", () => {
		const before = parseMarkdown("Hello world.");
		const parsed = parseMarkdown("Hello **world**!");
		const result = reconcileSourceBlocks(before, parsed, [], undefined);
		const id = before[0].id;

		expect(result.plan).toEqual([
			{ kind: "deleteText", id, field: "text", from: 11, to: 12 },
			{ kind: "insertText", id, field: "text", at: 11, text: "!" },
			{
				kind: "mark",
				id,
				field: "text",
				from: 6,
				to: 11,
				key: "bold",
				value: true,
			},
		]);
		expectRestores(before, parsed, result);
	});

	it("retains exact matches for large edits", () => {
		const before = Array.from({ length: 260 }, (_, index) =>
			paragraph(`old-${index}`, `unchanged stem before ${index}`),
		);
		const parsed = Array.from({ length: 260 }, (_, index) =>
			paragraph(`new-${index}`, `unchanged stem after ${index}`),
		);
		parsed[0].content = before[0].content;
		const result = reconcileSourceBlocks(before, parsed, [], undefined);

		expect(result.blocks[0]).toBe(before[0]);
		expect(result.blocks[1]).toBe(parsed[1]);
		expectRestores(before, parsed, result);
	});
});
