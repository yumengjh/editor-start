import { afterEach, expect, it, vi } from "vitest";
import { duplicateBlocks } from "../store/commands";
import { EditorStore } from "../store/store";
import { clone } from "./clone";
import { createBlock } from "./schema";

afterEach(() => vi.unstubAllGlobals());

it("copies block data where structuredClone is missing", () => {
	vi.stubGlobal("structuredClone", undefined);
	const file = new Uint8Array(2);
	const data = { list: [{ a: 1 }, null], text: "x", none: undefined, file };
	const copy = clone(data);
	expect(copy).toEqual(data);
	expect(copy.list).not.toBe(data.list);
	expect(copy.list[0]).not.toBe(data.list[0]);
	expect(copy.file).toBe(file);
});

it("blocks can still be duplicated there", () => {
	vi.stubGlobal("structuredClone", undefined);
	const block = createBlock("paragraph", {}, [{ text: "a" }]);
	const store = new EditorStore([block]);
	duplicateBlocks(store, [block.id]);
	expect(store.state.blocks.map((b) => b.content)).toEqual([
		[{ text: "a" }],
		[{ text: "a" }],
	]);
	expect(store.state.blocks[0].content).not.toBe(store.state.blocks[1].content);
});
