import { beforeEach, expect, it } from "vitest";
import { type BoardElement, readBoard } from "./model";
import { BoardStore, type ChangeOrigin } from "./store";

const note = (id: string, x = 0): BoardElement =>
	readBoard({ elements: [{ type: "sticky", id, x }] }).elements[0];

let events: (ChangeOrigin | null)[];
let store: BoardStore;
beforeEach(() => {
	events = [];
	store = new BoardStore(
		{ version: 1, elements: [note("a"), note("b")] },
		"dots",
		(origin) => events.push(origin),
	);
});
const changes = () => events.filter(Boolean);
const xs = () => store.elements.map((el) => (el.type === "line" ? 0 : el.x));

it("makes a whole drag one undo step and one change", () => {
	store.select(["a"]);
	for (const x of [1, 2, 3]) store.preview([note("a", x), note("b")]);
	expect(changes()).toEqual([]);
	expect(xs()).toEqual([3, 0]);
	store.commit();
	expect(changes()).toEqual(["edit"]);
	expect(store.revision).toBe(1);
	store.undo();
	expect(xs()).toEqual([0, 0]);
	expect(store.canUndo).toBe(false);
	store.redo();
	expect(xs()).toEqual([3, 0]);
	expect(changes()).toEqual(["edit", "undo", "redo"]);
});

it("drops a cancelled edit, and does not count one that changed nothing", () => {
	const before = store.elements;
	store.preview([note("a", 5), note("b")]);
	store.cancel();
	expect(store.elements).toBe(before);
	store.commit(before);
	store.preview([note("a", 5), note("b")]);
	store.commit(before);
	expect(store.elements).toBe(before);
	expect(store.canUndo).toBe(false);
	expect(changes()).toEqual([]);
});

it("undo during a drag drops the drag first", () => {
	store.commit([note("a", 1), note("b")]);
	store.preview([note("a", 9), note("b")]);
	store.undo();
	expect(xs()).toEqual([0, 0]);
	store.redo();
	expect(xs()).toEqual([1, 0]);
});

it("forgets redo after a new edit", () => {
	store.commit([note("a", 1)]);
	store.undo();
	store.commit([note("a", 2)]);
	expect(store.canRedo).toBe(false);
});

it("only selects what is there", () => {
	store.select(["a", "b", "ghost"]);
	expect([...store.selection]).toEqual(["a", "b"]);
	store.commit([note("b")]);
	expect([...store.selection]).toEqual(["b"]);
	expect(store.selected.map((el) => el.id)).toEqual(["b"]);
	expect(store.lookup("a")).toBeUndefined();
});

it("undoes the background, and starts over with new data", () => {
	store.setBackground("grid");
	store.setBackground("grid");
	expect(store.revision).toBe(1);
	expect(store.data.background).toBe("grid");
	store.undo();
	expect(store.background).toBe("dots");
	store.reset({ version: 1, background: "none", elements: [] });
	expect(store.data).toEqual({ version: 1, background: "none", elements: [] });
	expect([store.canUndo, store.canRedo]).toEqual([false, false]);
	expect(changes().at(-1)).toBe("set");
});
