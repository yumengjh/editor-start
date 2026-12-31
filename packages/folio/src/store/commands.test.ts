import { describe, expect, it } from "vitest";
import "../blocks/schemas";
import { createBlock, registerSchema } from "../model/schema";
import type { Block } from "../model/types";
import { deleteBlocks, deleteSelectedBlocks, subtreeEnd } from "./commands";
import { EditorStore } from "./store";

const texts = (store: EditorStore) =>
	store.state.blocks.map(({ id, content }: Block) =>
		(content ?? []).length ? id : "new",
	);
const make = (hidden: string[]) => {
	const store = new EditorStore(
		["a", "b", "c", "d"].map((id) => ({
			...createBlock("paragraph", {}, [{ text: id }]),
			id,
		})),
	);
	store.setHidden("test", hidden);
	return store;
};
/** The one the caret goes to, once it is on the page. */
const focused = (store: EditorStore) => {
	let found: string | undefined;
	for (const { id } of store.state.blocks)
		store.registerFocus(id, () => {
			found = id;
			return true;
		});
	return found;
};

describe("after deleting blocks the caret is in one that is shown", () => {
	const ways: [
		string,
		(store: EditorStore, from: string, to: string) => void,
	][] = [
		[
			"selected",
			(store, from, to) => {
				store.selectBlocks(from, to);
				deleteSelectedBlocks(store);
			},
		],
		[
			"by id",
			(store, from, to) => {
				const ids = store.state.blocks.map(({ id }) => id);
				deleteBlocks(store, ids.slice(ids.indexOf(from), ids.indexOf(to) + 1));
			},
		],
	];
	for (const [name, remove] of ways) {
		it(`${name}: behind it, when only what is hidden is before it`, () => {
			const store = make(["a"]);
			remove(store, "b", "c");
			expect(texts(store)).toEqual(["a", "d"]);
			expect(focused(store)).toBe("d");
		});
		it(`${name}: before it, past what is hidden`, () => {
			const store = make(["b"]);
			remove(store, "c", "c");
			expect(focused(store)).toBe("a");
		});
		it(`${name}: in a new one, when nothing else is shown`, () => {
			const store = make(["a"]);
			remove(store, "b", "d");
			expect(texts(store)).toEqual(["a", "new"]);
			expect(focused(store)).toBe(store.state.blocks[1].id);
		});
	}
});

it("has what is beneath an item beneath it, also with a drawing between them", () => {
	registerSchema({
		type: "over",
		content: false,
		defaults: () => ({}),
		floats: () => true,
		toMarkdown: () => "",
		toHtml: () => "",
	});
	const item = (indent: number) => createBlock("bulleted", { indent });
	const over = createBlock("over");
	const blocks = [item(0), over, item(1), over, item(0)] as Block[];
	expect(subtreeEnd(blocks, 0)).toBe(2);
	expect(subtreeEnd(blocks, 1)).toBe(1);
	expect(subtreeEnd(blocks, 2)).toBe(2);
});
