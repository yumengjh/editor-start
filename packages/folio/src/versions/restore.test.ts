import { describe, expect, it } from "vitest";
import { fromText } from "../model/inline";
import type { Block } from "../model/types";
import { canonicalizeBlock, canonicalJson } from "./canonical";
import type { BlockChange } from "./diff";
import { applyRestorePlan, createRestorePlan } from "./restore";

function paragraph(id: string, text = id): Block {
	return { id, type: "paragraph", props: {}, content: fromText(text) };
}

function location(block: Block, index: number) {
	return { id: block.id, index, hash: `hash:${block.id}:${index}` };
}

function modified(before: Block, after: Block): BlockChange {
	return {
		kind: "modified",
		before: location(before, 0),
		after: location(after, 0),
		moved: false,
	};
}

function snapshot(blocks: readonly Block[]): string {
	return canonicalJson(
		blocks.map((block) => ({ ...canonicalizeBlock(block), id: block.id })),
	);
}

describe("restore plans", () => {
	it("restores moves and modifications together and revives target identities", () => {
		const a = paragraph("a");
		const b = paragraph("b", "original heading");
		const c = paragraph("c");
		const oldId = paragraph("pasted", "same text");
		const obsolete = paragraph("obsolete");
		const heading = {
			...paragraph("b", "revised heading"),
			type: "heading",
			props: { level: 2 },
		};
		const revived = paragraph("revived");
		const originalId = paragraph("original", "same text");
		const current = [a, oldId, c, b, obsolete];
		const target = [heading, a, revived, c, originalId];
		const changes: BlockChange[] = [
			{
				kind: "moved",
				before: location(oldId, 1),
				after: location(originalId, 4),
			},
			{ kind: "removed", before: location(obsolete, 4) },
			{ kind: "added", after: location(revived, 2) },
			{
				kind: "modified",
				before: location(b, 3),
				after: location(heading, 0),
				moved: true,
			},
		];

		const plan = createRestorePlan(current, target, changes);
		expect(plan.filter((op) => op.kind === "moveBlocks")).toEqual([
			{ kind: "moveBlocks", ids: ["b"], after: null },
		]);
		expect(plan.filter((op) => op.kind === "insertBlocks")).toEqual([
			{ kind: "insertBlocks", after: "a", blocks: [revived] },
			{ kind: "insertBlocks", after: "c", blocks: [originalId] },
		]);
		expect(plan).toContainEqual({ kind: "setType", id: "b", type: "heading" });
		expect(snapshot(applyRestorePlan(current, plan))).toBe(snapshot(target));
	});

	it("uses the closest still-present target predecessor for a partial restore", () => {
		const a = paragraph("a");
		const b = paragraph("b");
		const absent = paragraph("absent");
		const first = paragraph("first");
		const second = paragraph("second");
		const extra = paragraph("extra");
		const current = [b, extra, a];
		const target = [a, absent, first, second, b];
		const changes: BlockChange[] = [
			{ kind: "added", after: location(second, 3) },
			{ kind: "added", after: location(first, 2) },
			{ kind: "removed", before: location(extra, 1) },
			{ kind: "moved", before: location(b, 0), after: location(b, 4) },
			{ kind: "added", after: location(absent, 1) },
		];

		const plan = createRestorePlan(
			current,
			target,
			changes,
			(change) => change.kind === "added" && change.after.id !== absent.id,
		);
		expect(plan).toEqual([
			{ kind: "insertBlocks", after: "a", blocks: [first] },
			{ kind: "insertBlocks", after: "first", blocks: [second] },
		]);
		expect(applyRestorePlan(current, plan)).toEqual([
			b,
			extra,
			a,
			first,
			second,
		]);
	});

	it("restores a selected fallback modification at the target position with its target ID", () => {
		const before = paragraph("new-id", "with changes");
		const after = paragraph("old-id", "without changes");
		const absent = paragraph("absent");
		const adjacent = paragraph("adjacent");
		const current = [adjacent, before];
		const target = [absent, after, adjacent];
		const changes: BlockChange[] = [
			{ kind: "added", after: location(absent, 0) },
			{
				kind: "modified",
				before: location(before, 1),
				after: location(after, 1),
				moved: false,
			},
		];
		const plan = createRestorePlan(
			current,
			target,
			changes,
			(change) => change.kind === "modified",
		);

		expect(plan).toEqual([
			{ kind: "deleteBlocks", ids: ["new-id"] },
			{ kind: "insertBlocks", after: null, blocks: [after] },
		]);
		expect(applyRestorePlan(current, plan)).toEqual([after, adjacent]);
	});

	it("adjusts marks at UTF-16 offsets after inserting and deleting text", () => {
		const before: Block = {
			...paragraph("rich"),
			content: [
				{ text: "😀", marks: { bold: true } },
				{ text: "删除" },
				{ text: " keep this phrase and ", marks: { link: "old" } },
				{ text: "finish", marks: { italic: true } },
			],
		};
		const after: Block = {
			...before,
			content: [
				{ text: "😀", marks: { bold: true, code: true } },
				{ text: " keep this phrase and " },
				{ text: "新增", marks: { color: "red" } },
				{ text: "finish", marks: { italic: true } },
			],
		};

		const plan = createRestorePlan(
			[before],
			[after],
			[modified(before, after)],
		);
		expect(plan).toContainEqual({
			kind: "deleteText",
			id: "rich",
			field: "text",
			from: 2,
			to: 4,
		});
		expect(plan).toContainEqual({
			kind: "insertText",
			id: "rich",
			field: "text",
			at: 24,
			text: "新增",
			marks: { color: "red" },
		});
		expect(plan).toContainEqual({
			kind: "mark",
			id: "rich",
			field: "text",
			from: 0,
			to: 2,
			key: "code",
			value: true,
		});
		expect(plan).toContainEqual({
			kind: "mark",
			id: "rich",
			field: "text",
			from: 2,
			to: 24,
			key: "link",
			value: null,
		});
		expect(snapshot(applyRestorePlan([before], plan))).toBe(snapshot([after]));
	});

	it("edits code as text and distinguishes a removed prop from null", () => {
		const before: Block = {
			id: "code",
			type: "code",
			props: { code: "let a = 1;\n", language: "js", obsolete: true },
		};
		const after: Block = {
			id: "code",
			type: "code",
			props: { code: "let a = 10;\n", language: null },
		};
		const plan = createRestorePlan(
			[before],
			[after],
			[modified(before, after)],
		);

		expect(plan).toEqual([
			{ kind: "insertText", id: "code", field: "code", at: 9, text: "0" },
			{
				kind: "setProps",
				id: "code",
				patch: { language: null },
				remove: ["obsolete"],
			},
		]);
		expect(applyRestorePlan([before], plan)).toEqual([after]);
	});

	it("preserves the difference between absent and empty content across type changes", () => {
		const text = paragraph("switch", "remove this text");
		const code: Block = { id: text.id, type: "code", props: { code: "" } };
		const empty = paragraph(text.id, "");
		const toCode = createRestorePlan([text], [code], [modified(text, code)]);
		const toText = createRestorePlan([code], [empty], [modified(code, empty)]);

		expect(toCode).toContainEqual({
			kind: "deleteText",
			id: text.id,
			field: "text",
			from: 0,
			to: 16,
		});
		expect(toText).toContainEqual({
			kind: "setType",
			id: text.id,
			type: "paragraph",
			content: true,
		});
		const restoredCode = applyRestorePlan([text], toCode);
		expect(restoredCode).toEqual([code]);
		expect(restoredCode[0]).not.toHaveProperty("content");
		expect(applyRestorePlan(restoredCode, toText)).toEqual([empty]);
	});

	it("copies table patches, inserted blocks, and untouched blocks independently", () => {
		const kept: Block<{ style: { color: string } }> = {
			...paragraph("kept"),
			props: { style: { color: "red" } },
		};
		const before: Block = {
			id: "table",
			type: "table",
			props: { rows: [[[{ text: "old" }]]] },
		};
		const after: Block<{ rows: { text: string }[][][] }> = {
			id: before.id,
			type: "table",
			props: { rows: [[[{ text: "new" }]]] },
		};
		const added = paragraph("added");
		const current = [kept, before];
		const target = [kept, after, added];
		const plan = createRestorePlan(current, target, [
			{
				kind: "modified",
				before: location(before, 1),
				after: location(after, 1),
				moved: false,
			},
			{ kind: "added", after: location(added, 2) },
		]);
		const expected = structuredClone(target);
		expect(plan[0]).toEqual({
			kind: "setProps",
			id: "table",
			patch: { rows: after.props.rows },
			remove: [],
		});
		after.props.rows[0][0][0].text = "modified outside the plan";
		if (added.content) added.content[0].text = "modified outside the plan";

		const restored = applyRestorePlan(current, plan);
		expect(restored).toEqual(expected);
		kept.props.style.color = "blue";
		for (const op of plan) {
			if (op.kind === "setProps") {
				expect(restored[1].props.rows).not.toBe(op.patch.rows);
			}
			if (op.kind === "insertBlocks") {
				expect(restored[2].content).not.toBe(op.blocks[0].content);
				op.blocks[0].type = "heading";
			}
		}
		expect(restored).toEqual(expected);
	});
});
