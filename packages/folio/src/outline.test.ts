import { describe, expect, it } from "vitest";
import { foldsOf, markedRow, outlineRows, readAt } from "./outline";
import type { EditorStore } from "./store/store";

/** "1 a", "2 b": level and id. */
const outline = (list: string, current: string | null = null) => ({
	headings: list.split(", ").map((each) => {
		const [level, id] = each.split(" ");
		return { id, level: Number(level), text: id };
	}),
	current,
});
const shown = (
	list: string,
	folded: string[] = [],
	current: string | null = null,
) => {
	const all = outline(list, current);
	const rows = outlineRows(all.headings, new Set(folded));
	const marked = markedRow(all, rows);
	return rows.map(
		({ id, open }) =>
			`${id}${open === undefined ? "" : open ? "-" : "+"}${id === marked ? "*" : ""}`,
	);
};

describe("outlineRows", () => {
	it("offers to fold what has something beneath it", () => {
		expect(shown("2 a, 3 b, 3 c, 2 d")).toEqual(["a-", "b", "c", "d"]);
		expect(outlineRows([], new Set())).toEqual([]);
	});
	it("leaves out all that is deeper, until the next as high", () => {
		expect(shown("2 a, 3 b, 4 c, 3 d, 2 e", ["a"])).toEqual(["a+", "e"]);
		expect(shown("2 a, 3 b, 4 c, 3 d, 2 e", ["b"])).toEqual([
			"a-",
			"b+",
			"d",
			"e",
		]);
		// Also where a level is left out, and where one ends higher.
		expect(shown("2 a, 4 b, 1 c", ["a"])).toEqual(["a+", "c"]);
	});
	it("does not fold a title that all are beneath", () => {
		expect(shown("1 t, 2 a, 3 b", ["t"])).toEqual(["t", "a-", "b"]);
		// Two of them are no title.
		expect(shown("1 t, 2 a, 1 u", ["t"])).toEqual(["t+", "u"]);
	});
	it("marks the one that the text in view is folded into", () => {
		expect(shown("2 a, 3 b, 4 c, 2 d", [], "c")).toEqual([
			"a-",
			"b-",
			"c*",
			"d",
		]);
		expect(shown("2 a, 3 b, 4 c, 2 d", ["b"], "c")).toEqual(["a-", "b+*", "d"]);
		expect(shown("2 a, 3 b, 4 c, 2 d", ["a", "b"], "c")).toEqual(["a+*", "d"]);
	});
});

it("folds are shared by the lists of one editor", () => {
	const store = {} as EditorStore;
	let told = 0;
	const off = foldsOf(store).subscribe(() => told++);
	foldsOf(store).toggle("a");
	expect([...foldsOf(store).get()]).toEqual(["a"]);
	foldsOf(store).toggle("a");
	expect(foldsOf(store).get().size).toBe(0);
	off();
	foldsOf(store).toggle("a");
	expect(told).toBe(2);
	expect(foldsOf({} as EditorStore).get().size).toBe(0);
});

describe("readAt: which height of the window is being read", () => {
	const port = { clientHeight: 800, scrollHeight: 4000, top: 0 };
	it("is below the edge, and below what lies over it", () => {
		expect(readAt({ ...port, scrollTop: 1000 })).toBe(80);
		expect(readAt({ ...port, scrollTop: 1000, top: 120 })).toBe(152);
	});
	it("goes down to the end of the page over the last screen", () => {
		expect(readAt({ ...port, scrollTop: 2400 })).toBe(80);
		expect(readAt({ ...port, scrollTop: 2800 })).toBe(250);
		expect(readAt({ ...port, scrollTop: 3200 })).toBe(760);
	});
	it("stays at the top of a short page until it is scrolled", () => {
		const short = { clientHeight: 800, scrollHeight: 900, top: 0 };
		expect(readAt({ ...short, scrollTop: 0 })).toBe(80);
		expect(readAt({ ...short, scrollTop: 100 })).toBe(760);
		expect(readAt({ ...short, scrollHeight: 700, scrollTop: 0 })).toBe(80);
	});
});
