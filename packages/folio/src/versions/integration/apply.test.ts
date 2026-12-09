import { expect, it } from "vitest";
import { fromText } from "../../model/inline";
import type { Block } from "../../model/types";
import { canonicalizeBlock, hashBlocks } from "../canonical";
import { diffManifests } from "../diff";
import { buildManifest, MemoryNodeStore } from "../manifest";
import { applyRestorePlan, createRestorePlan } from "../restore";
import { applyPlan } from "./apply";

function randomFor(seed: number) {
	let value = seed;
	return (limit: number) => {
		value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
		return value % limit;
	};
}

function block(id: string, variant: number): Block {
	if (variant % 5 === 0)
		return {
			id,
			type: "code",
			props: { code: `let v = ${variant};`, language: "js" },
		};
	if (variant % 5 === 1)
		return {
			id,
			type: "table",
			props: { rows: [[[{ text: `cell ${variant}` }], []]], align: [null] },
		};
	return {
		id,
		type: variant % 5 === 2 ? "heading" : "paragraph",
		props: variant % 5 === 2 ? { level: 2 } : {},
		content: [
			{ text: `block ${variant} ` },
			{ text: "bold", marks: { bold: true } },
		],
	};
}

const shape = (blocks: readonly Block[]) =>
	blocks.map((b) => ({ id: b.id, ...canonicalizeBlock(b) }));

it("matches the reference executor and keeps untouched blocks", async () => {
	for (let seed = 1; seed <= 30; seed++) {
		const random = randomFor(seed);
		const before = Array.from({ length: 20 + random(120) }, (_, i) =>
			block(`b${i}`, random(40)),
		);
		const after = before.slice();
		for (let i = 0; i < 1 + random(30); i++) {
			const index = random(after.length);
			const current = after[index];
			const kind = random(6);
			if (!current || kind === 0)
				after.splice(random(after.length + 1), 0, block(`n${i}`, random(40)));
			else if (kind === 1) after.splice(index, 1);
			else if (kind === 2) {
				const [moved] = after.splice(index, 1);
				after.splice(random(after.length + 1), 0, moved);
			} else if (kind === 3) after[index] = block(current.id, random(40));
			else if (kind === 4 && current.content)
				after[index] = {
					...current,
					content: [...current.content, ...fromText(" edited")],
				};
			else after[index] = { ...current, id: `re${i}` };
		}
		const store = new MemoryNodeStore();
		const payloads = new Map<string, Block>();
		const root = async (blocks: Block[]) => {
			const hashes = await hashBlocks(blocks);
			blocks.forEach((b, i) => {
				payloads.set(hashes[i], b);
			});
			return buildManifest(
				store,
				blocks.map((b, i) => ({ id: b.id, hash: hashes[i] })),
			);
		};
		const changes = diffManifests(
			store,
			await root(before),
			await root(after),
			{ loadBlock: (hash) => payloads.get(hash) },
		);
		const plan = createRestorePlan(before, after, changes);
		const result = applyPlan(before, plan);
		expect(shape(result), `seed ${seed}`).toEqual(
			shape(applyRestorePlan(before, plan)),
		);
		expect(shape(result), `seed ${seed}`).toEqual(shape(after));

		const touched = new Set<string>();
		for (const op of plan) {
			if (op.kind === "insertBlocks")
				for (const b of op.blocks) touched.add(b.id);
			else if (op.kind !== "deleteBlocks" && op.kind !== "moveBlocks")
				touched.add(op.id);
		}
		const original = new Map(before.map((b) => [b.id, b]));
		for (const b of result)
			if (!touched.has(b.id))
				expect(b, `seed ${seed} ${b.id}`).toBe(original.get(b.id));
	}
});

it("returns a copy for an empty plan", () => {
	const blocks = [block("a", 3)];
	const result = applyPlan(blocks, []);
	expect(result).toEqual(blocks);
	expect(result).not.toBe(blocks);
	expect(result[0]).toBe(blocks[0]);
});
