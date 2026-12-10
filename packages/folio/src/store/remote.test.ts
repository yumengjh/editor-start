import { describe, expect, it } from "vitest";
import type { Block } from "../model/types";
import { applyBlockChanges, type RemoteBlockChange } from "./remote";
import { EditorStore } from "./store";

const p = (id: string, text = id): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text }],
});
const ids = (blocks: readonly Block[]) => blocks.map((b) => b.id).join(" ");
const textOf = (blocks: readonly Block[]) =>
	blocks.map((b) => b.content?.[0]?.text).join(" ");

describe("applyBlockChanges", () => {
	const doc = ["a", "b", "c", "d"].map((id) => p(id));

	it("replaces in place, deletes, inserts and moves", () => {
		const out = applyBlockChanges(doc, [
			{ id: "b", block: p("b", "B") },
			{ id: "c", deleted: true },
			{ id: "x", block: p("x"), after: "a" },
			{ id: "d", block: p("d"), after: null },
			{ id: "z", block: p("z") },
		]);
		expect(ids(out)).toBe("d a x b z");
		expect(textOf(out)).toBe("d a x B z");
		expect(out[1]).toBe(doc[0]);
	});

	it("keeps chains in order and puts later inserts after the same anchor first", () => {
		const chain = applyBlockChanges(doc, [
			{ id: "x", block: p("x"), after: "b" },
			{ id: "y", block: p("y"), after: "x" },
			{ id: "z", block: p("z"), after: "y" },
		]);
		expect(ids(chain)).toBe("a b x y z c d");
		const same = applyBlockChanges(doc, [
			{ id: "x", block: p("x"), after: "b" },
			{ id: "y", block: p("y"), after: "b" },
		]);
		expect(ids(same)).toBe("a b y x c d");
	});

	it("falls back to the start for an unknown anchor and survives cycles", () => {
		expect(
			ids(applyBlockChanges(doc, [{ id: "x", block: p("x"), after: "nope" }])),
		).toBe("x a b c d");
		const cycle: RemoteBlockChange[] = [
			{ id: "x", block: p("x"), after: "y" },
			{ id: "y", block: p("y"), after: "x" },
		];
		expect(ids(applyBlockChanges(doc, cycle))).toBe("a b c d x y");
	});

	it("rebases a snapshot by the reference document's order", () => {
		const changes: RemoteBlockChange[] = [
			{ id: "x", block: p("x"), after: "c" },
			{ id: "a", block: p("a", "A") },
		];
		const current = applyBlockChanges(doc, changes);
		// An older snapshot without "c": x goes after its nearest predecessor it has.
		const snapshot = [p("a"), p("b"), p("d")];
		expect(ids(applyBlockChanges(snapshot, changes, current))).toBe("a b x d");
		expect(textOf(applyBlockChanges(snapshot, changes, current))).toBe(
			"A b x d",
		);
	});
});

describe("EditorStore.applyRemote", () => {
	it("is not an undo step, and undo keeps remote changes", () => {
		const store = new EditorStore([p("a"), p("b")]);
		const origins: string[] = [];
		store.subscribeChanges((change) => origins.push(change.origin));
		store.update("a", () => p("a", "local"));
		store.applyRemote([
			{ id: "b", block: p("b", "remote") },
			{ id: "c", block: p("c", "new"), after: "b" },
		]);
		expect(textOf(store.state.blocks)).toBe("local remote new");
		store.undo();
		expect(textOf(store.state.blocks)).toBe("a remote new");
		expect(store.state.canUndo).toBe(false);
		store.redo();
		expect(textOf(store.state.blocks)).toBe("local remote new");
		expect(origins).toEqual(["edit", "remote", "undo", "redo"]);
	});

	it("reports the changed ids and removes deleted blocks from history too", () => {
		const store = new EditorStore([p("a"), p("b"), p("c")]);
		let last: unknown;
		store.subscribeChanges((change) => {
			last = change;
		});
		store.update("a", () => p("a", "A"));
		store.applyRemote([{ id: "c", deleted: true }]);
		expect(last).toMatchObject({ origin: "remote", blockIds: ["c"] });
		store.undo();
		expect(ids(store.state.blocks)).toBe("a b");
	});
});
