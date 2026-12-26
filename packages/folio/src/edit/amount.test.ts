import { describe, expect, it } from "vitest";
import { type Block, EditorStore, parseMarkdown } from "../core";
import { amountOf, passagesOf } from "./amount";

const blocks = parseMarkdown(
	"# 周会 Notes\n\n定价 8000 元，定价不变。\n\n- [ ] 问定价\n- [x] 订票\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n```js\nlet cat = category;\n```",
) as Block[];

describe("how much there is", () => {
	it("counts words and characters as the editor does", () => {
		const { words, chars } = new EditorStore(blocks).getStats();
		expect(amountOf(passagesOf(blocks))).toMatchObject({
			words,
			characters: chars,
		});
	});

	it("counts blocks by their kind, and to-dos by whether they are done", () => {
		const empty = { ...blocks[1], id: "e", content: [] };
		const amount = amountOf(passagesOf([...blocks, empty]));
		expect({ ...amount.kinds }).toEqual({
			heading: 1,
			paragraph: 1,
			todo: 2,
			table: 1,
			code: 1,
		});
		expect(amount.blocks).toBe(6);
		expect(amount.todos).toEqual({ done: 1, open: 1 });
	});

	it("counts phrases in any case, as parts of words or only whole", () => {
		const of = (phrases: string[], whole = false) =>
			amountOf(passagesOf(blocks), phrases, whole).found;
		expect(of(["定价", "NOTES", "没有", " cat "])).toEqual([3, 1, 0, 2]);
		expect(of(["定价", "cat"], true)).toEqual([3, 1]);
		const passage = { kind: "paragraph", text: "aaaa 价格价格价格" };
		expect(amountOf([passage], ["aa", "价格价格"]).found).toEqual([2, 1]);
	});

	it("takes a block it cannot read, and a kind of any name", () => {
		const broken = { id: "x", type: "table", props: { rows: 3 } } as Block;
		const odd = { id: "y", type: "__proto__", props: {} } as Block;
		const amount = amountOf(passagesOf([broken, odd]));
		expect(amount.blocks).toBe(2);
		expect(Object.keys(amount.kinds)).toEqual(["table", "__proto__"]);
	});
});
