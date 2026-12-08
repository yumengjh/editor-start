import { expect, it } from "vitest";
import type { Block } from "../model/types";
import { canonicalizeBlock, hashBlocks } from "./canonical";
import { diffManifests } from "./diff";
import { buildManifest, MemoryNodeStore } from "./manifest";
import { applyRestorePlan, createRestorePlan } from "./restore";

function randomFor(seed: number) {
	let value = seed;
	return (limit: number) => {
		value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
		return value % limit;
	};
}

function sampleBlock(id: string, variant: number): Block {
	if (variant % 7 === 0)
		return {
			id,
			type: "table",
			props: {
				rows: [
					[[{ text: `列 ${variant}`, marks: { bold: true } }]],
					[[{ text: "🐱" }], []],
				],
				align: ["center", null],
			},
		};
	if (variant % 7 === 1)
		return {
			id,
			type: "code",
			props: { code: `const n = ${variant};`, language: "js" },
		};
	if (variant % 7 === 2)
		return {
			id,
			type: "image",
			props: { src: `/image/${variant}.jpg`, alt: "", width: variant },
		};
	return {
		id,
		type: variant % 7 === 3 ? "todo" : "paragraph",
		props:
			variant % 7 === 3
				? { checked: Boolean(variant % 2), indent: 1 }
				: { custom: { size: variant, color: null } },
		content: [
			{ text: `版本 ${variant}，` },
			{ text: "修改🦊", marks: { italic: true } },
		],
	};
}

it("round-trips randomized documents and edit sequences through manifests and Tx plans", async () => {
	for (let seed = 1; seed <= 40; seed++) {
		const random = randomFor(seed);
		const before = Array.from({ length: random(160) }, (_, i) =>
			sampleBlock(`old-${i}`, random(50)),
		);
		const after = structuredClone(before);
		for (let i = 0; i < 100; i++) {
			const index = random(after.length);
			const block = after[index];
			const kind = random(7);
			if (!block || kind === 0)
				after.splice(
					random(after.length + 1),
					0,
					sampleBlock(`new-${i}`, random(50)),
				);
			else if (kind === 1) after.splice(index, 1);
			else if (kind === 2) {
				const moved = after.splice(index, 1);
				after.splice(random(after.length + 1), 0, ...moved);
			} else if (kind === 3) {
				after[index] = sampleBlock(block.id, random(50));
			} else if (kind === 4) {
				after[index] = { ...block, id: `reimported-${i}` };
			} else if (kind === 5 && block.content) {
				block.content.push({
					text: "跨块 编 辑",
					marks: { link: "/versions" },
				});
			} else {
				block.props = { ...block.props, note: `updated-${i}` };
				delete block.props.custom;
			}
		}
		const store = new MemoryNodeStore();
		const payloads = new Map<string, Block>();
		const snapshot = async (blocks: Block[]) => {
			const hashes = await hashBlocks(blocks);
			return buildManifest(
				store,
				blocks.map((block, index) => {
					const hash = hashes[index];
					payloads.set(hash, block);
					return { hash, id: block.id };
				}),
			);
		};
		const beforeRoot = await snapshot(before);
		const afterRoot = await snapshot(after);
		const changes = diffManifests(store, beforeRoot, afterRoot, {
			loadBlock: (hash) => payloads.get(hash),
		});
		const plan = createRestorePlan(before, after, changes);
		const restored = applyRestorePlan(before, plan);
		expect(
			restored.map((block) => ({ id: block.id, ...canonicalizeBlock(block) })),
			`seed ${seed}`,
		).toEqual(
			after.map((block) => ({ id: block.id, ...canonicalizeBlock(block) })),
		);
	}
});
