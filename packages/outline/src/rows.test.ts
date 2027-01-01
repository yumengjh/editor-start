import { describe, expect, it } from "vitest";
import { beginning, long, nearest, parentsOf, rowsOf, thinned } from "./rows";

/** "1 a, 2 b": level and id. */
const list = (words: string) =>
	words.split(", ").map((each) => {
		const [level, id] = each.split(" ");
		return { id, level: Number(level), text: id };
	});
const shown = (
	words: string,
	folded: string[] = [],
	current: string | null = null,
) =>
	rowsOf({ headings: list(words), current }, new Set(folded)).map(
		({ id, depth, open, marked }) =>
			`${depth}${id}${open === undefined ? "" : open ? "-" : "+"}${marked ? "*" : ""}`,
	);

describe("the rows of the list", () => {
	it("are moved in by what they lie beneath, not by their level", () => {
		expect(shown("2 a, 4 b, 4 c, 2 d")).toEqual(["0a-", "1b", "1c", "0d"]);
		expect(shown("3 a, 2 b, 3 c")).toEqual(["0a", "0b-", "1c"]);
	});
	it("keep the title, which moves nothing in and cannot be folded", () => {
		expect(shown("1 t, 2 a, 3 b, 2 c", ["t"])).toEqual([
			"0t",
			"0a-",
			"1b",
			"0c",
		]);
		expect(parentsOf(list("1 t, 2 a, 3 b"))).toEqual(["a"]);
		// Two of them are no title.
		expect(shown("1 t, 2 a, 1 u", ["t"])).toEqual(["0t+", "0u"]);
	});
	it("mark the one that the current one is folded into", () => {
		expect(shown("2 a, 3 b, 4 c, 2 d", ["b"], "c")).toEqual([
			"0a-",
			"1b+*",
			"0d",
		]);
		expect(shown("2 a, 3 b, 4 c, 2 d", ["a"], "c")).toEqual(["0a+*", "0d"]);
	});
	it("are none without headings", () => {
		expect(rowsOf({ headings: [], current: null }, new Set())).toEqual([]);
	});
});

describe("the dashes", () => {
	const all = list("1 t, 2 a, 3 b, 3 c, 2 d, 4 e");
	it("are all there where there is room", () => {
		expect(thinned(all, 6)).toEqual([0, 1, 2, 3, 4, 5]);
	});
	it("lose the deepest levels first", () => {
		expect(thinned(all, 5)).toEqual([0, 1, 2, 3, 4]);
		expect(thinned(all, 4)).toEqual([0, 1, 4]);
	});
	it("then every second or third of what is left", () => {
		const flat = list(
			Array.from({ length: 30 }, (_, i) => `2 h${i}`).join(", "),
		);
		expect(thinned(flat, 10)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27]);
		// A title is not all that is left.
		expect(thinned([...list("1 t"), ...flat], 16)).toHaveLength(16);
	});
	it("show the last one before the heading that is read", () => {
		expect(nearest([0, 1, 4], 3)).toBe(1);
		expect(nearest([0, 1, 4], 5)).toBe(2);
		expect(nearest([2, 4], 0)).toBe(0);
	});
	it("are longest under the pointer, and get shorter evenly", () => {
		expect([0, 1, 2, 3, 4, 9].map((far) => Math.round(long(far) * 26))).toEqual(
			[26, 20, 15, 10, 6, 6],
		);
	});
});

describe("what a card says", () => {
	const words = (id: string, type: string, text?: string) => ({
		id,
		type,
		...(text === undefined ? {} : { content: [{ text }] }),
	});
	const blocks = [
		words("a", "heading", "a"),
		words("p", "paragraph", " 第一段 "),
		words("i", "image"),
		words("q", "quote", "第二段"),
		words("b", "heading", "b"),
		words("c", "heading", "c"),
		words("d", "heading", "d"),
		words("r", "paragraph", "x".repeat(900)),
	];
	const headings = list("2 a, 2 b, 3 c, 3 d");
	it("is how the part begins", () => {
		expect(beginning(blocks, headings, 0)).toBe("第一段 第二段");
		expect(beginning(blocks, headings, 3)).toHaveLength(280);
	});
	it("or what is beneath a heading without a text", () => {
		expect(beginning(blocks, headings, 1)).toBe("c · d");
		expect(beginning(blocks, headings, 2)).toBe("");
	});
});
