import { expect, it } from "vitest";
import { type Block, createBlock, installPlugin, parseMarkdown } from "../core";
import { partsOf } from "./blocks";
import { type Edit, edit } from "./edit";

/** Nothing but this test knows such a block: its Markdown is only numbers. */
installPlugin({
	name: "sketch",
	blocks: [
		{
			type: "sketch",
			schema: {
				describe: ({ props }) =>
					((props.of as string[] | undefined) ?? []).map((text, i) => ({
						...(i && { id: `s${i}` }),
						text,
					})),
			},
		},
	],
});

const say = (id: string, text: string): Block => ({
	...createBlock("paragraph", {}, [{ text }]),
	id,
});
const sketch: Block = {
	...createBlock("sketch", {
		of: ["A sketch:", "a cat\nwith ``` in it"],
		points: "AAEC",
	}),
	id: "c 1",
};
const blocks = [say("a", "one"), sketch, say("b", "two")];
const read = partsOf(blocks);
const done = (...edits: Edit[]) => {
	const { wrong, ...rest } = edit(blocks, edits) as {
		wrong?: string;
		blocks: (Block | number)[];
	};
	if (wrong) throw new Error(wrong);
	return rest.blocks;
};

it("tells what is in it, and not the points", () => {
	expect(read[1].trimEnd()).toBe(
		"````yueditor:block/c%201\n- A sketch:\n- [s1] a cat with ``` in it\n````",
	);
	expect(partsOf(blocks, true)[1]).toContain("AAEC");
	expect(parseMarkdown(partsOf(blocks, true).join(""))[1].props).toEqual(
		sketch.props,
	);
	// One that says nothing is given as it is.
	expect(partsOf([createBlock("sketch", { points: "AAEC" })])[0]).toContain(
		"AAEC",
	);
});

it("is the block as it was wherever it is given back", () => {
	expect(done({ do: "write", markdown: read.join("") })).toEqual([0, 1, 2]);
	expect(
		done({ do: "write", markdown: `new\n\n${read[1]}\n\ntwo` }).slice(1),
	).toEqual([1, 2]);
	expect(done({ do: "set", block: "c 1", markdown: read[1] })).toEqual([
		0, 1, 2,
	]);
	const [, copy] = done({ do: "insert", after: "a", markdown: read[1] });
	expect(copy).toMatchObject({ type: "sketch", props: sketch.props });
	expect((copy as Block).id).not.toBe("c 1");
	// Around it the words can be changed.
	expect(done({ do: "replace", old: "two", new: "three" })).toMatchObject([
		0,
		1,
		{ id: "b", content: [{ text: "three" }] },
	]);
});

it("cannot be written by its words, and says so", () => {
	expect(() => done({ do: "replace", old: "a cat", new: "a dog" })).toThrow(
		"only tells what is in it",
	);
	expect(() =>
		done({
			do: "insert",
			after: "a",
			markdown: "```yueditor:block/gone\n- x\n```",
		}),
	).toThrow("not here");
	expect(done({ do: "delete", delete: ["c 1"] })).toEqual([0, 2]);
});
