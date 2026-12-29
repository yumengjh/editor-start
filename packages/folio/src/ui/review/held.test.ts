import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../model/types";
import { makeChanges } from "../../review/changes";
import type { ReviewDecision, ReviewSet } from "../../review/types";
import { createEditorStorage, memoryDriver } from "../../storage/storage";
import { EditorStore } from "../../store/store";
import { type HeldChange, HeldChanges, readHeld } from "./held";
import { ReviewSession } from "./session";

/*
 * The page is closed while the user is in a proposed change: what was saved of
 * the document has it, and nobody said yes.
 */

const text = (id: string, words: string): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text: words }],
});
const wordsOf = (blocks: readonly Block[]) =>
	blocks.map(({ id, content }) => {
		const runs = (content ?? []) as { text: string }[];
		return `${id}: ${runs.map((run) => run.text).join("")}`;
	});

function start(
	store: EditorStore,
	sets: readonly ReviewSet[],
	{
		own = true,
		held = [] as readonly HeldChange[],
		previous = undefined as ReviewSession | undefined,
	} = {},
) {
	const told: ReviewDecision[] = [];
	previous?.dispose(true);
	const session = new ReviewSession(
		store,
		sets,
		{ onDecide: (decision) => told.push(decision) },
		() => {},
		(change) => change(),
		(run) => {
			run();
			return () => {};
		},
		() => () => true,
		() => () => {},
		own ? {} : false,
		previous,
		undefined,
		held,
	);
	return { session, told };
}
const settled = async () => {
	await Promise.resolve();
	await Promise.resolve();
	vi.runAllTimers();
};
const asked = (session: ReviewSession) =>
	session.view.groups
		.map(({ set, items }) =>
			[
				set.id,
				items
					.map(({ change }) => (change.before ?? change.after)?.id)
					.sort()
					.join("+"),
				items.some(({ edited }) => edited) ? "edited" : "",
			].join(" "),
		)
		.sort();
/** What comes back from a store: nothing is the same object. */
const saved = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const before = [
	text("a", "one"),
	text("b", "two"),
	text("c", "three"),
	text("d", "four"),
];
const after = [
	text("a", "ONE"),
	text("b", "two"),
	text("n", "new"),
	text("d", "FOUR"),
];
const setOf = (together: boolean): ReviewSet => ({
	id: "s",
	by: "AI",
	changes: makeChanges(before, after).map((change) =>
		together ? { ...change, group: "together" } : change,
	),
});
const write = (store: EditorStore, id: string, words: string) =>
	store.commit(
		store.state.blocks.map((block) =>
			block.id === id ? text(id, words) : block,
		),
	);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the page is closed while one is in a proposed change", () => {
	for (const own of [true, false])
		for (const together of [true, false]) {
			const how = `${together ? "of several" : "by itself"}${own ? "" : ", own not marked"}`;
			it(`nothing was written: all is as before (${how})`, async () => {
				const sets = [setOf(together)];
				const store = new EditorStore(before);
				const first = start(store, sets, { own });
				const was = asked(first.session);
				first.session.take(first.session.view.groups[0].key, "a");
				const blocks = saved(store.state.blocks);
				expect(wordsOf(blocks)).not.toEqual(wordsOf(before));

				const again = new EditorStore(blocks);
				const { session, told } = start(again, saved(sets), {
					own,
					held: saved(first.session.held()),
				});
				await settled();
				expect(told).toEqual([]);
				expect(asked(session)).toEqual(was);
				expect(wordsOf(again.state.blocks)).toEqual(wordsOf(before));
				expect(session.held()).toEqual([]);
				session.decide(true, "all");
				expect(wordsOf(again.state.blocks)).toEqual(wordsOf(after));
			});
			it(`something was written: it is there, and to be decided on (${how})`, async () => {
				const sets = [setOf(together)];
				const store = new EditorStore(before);
				const first = start(store, sets, { own });
				first.session.take(first.session.view.groups[0].key, "a");
				write(store, "a", "ONE and mine");
				const blocks = saved(store.state.blocks);

				const again = new EditorStore(blocks);
				const { session, told } = start(again, saved(sets), {
					own,
					held: saved(first.session.held()),
				});
				await settled();
				expect(told).toEqual([]);
				expect(wordsOf(again.state.blocks)).toEqual(wordsOf(blocks));
				const group = session.view.groups.find(({ items }) =>
					items.some((i) => i.edited),
				);
				expect(group).toBeDefined();
				session.decide(false, group?.key ?? null);
				expect(wordsOf(again.state.blocks)).toEqual(wordsOf(before));
				expect(told).toHaveLength(1);
				expect(told[0]).toMatchObject({ set: "s", accepted: false });
				session.takeBack(1);
				expect(wordsOf(again.state.blocks)).toEqual(wordsOf(blocks));
				session.decide(true, group?.key ?? null);
				expect(told[told.length - 1]).toMatchObject({
					set: "s",
					accepted: true,
					edited: ["a"].map(
						(id) => sets[0].changes.find((c) => c.before?.id === id)?.id,
					),
				});
			});
		}

	it("is left: what was written is no yes where it can be kept, and one where it cannot", () => {
		for (const holds of [true, false]) {
			const store = new EditorStore(before);
			const { session, told } = start(store, [setOf(false)]);
			session.take(session.view.groups[0].key, "a");
			write(store, "a", "ONE and mine");
			session.dispose(false, holds);
			expect(told.map(({ set, accepted }) => [set, accepted])).toEqual(
				holds ? [] : [["s", true]],
			);
			expect(wordsOf(store.state.blocks)[0]).toBe("a: ONE and mine");
		}
	});

	it("goes by the document: one that was not saved in it is only proposed", () => {
		const store = new EditorStore(before);
		const first = start(store, [setOf(true)]);
		const was = asked(first.session);
		first.session.take(first.session.view.groups[0].key, "a");
		const { session, told } = start(new EditorStore(before), [setOf(true)], {
			held: first.session.held(),
		});
		expect(told).toEqual([]);
		expect(asked(session)).toEqual(was);
	});

	it("leaves alone what is no longer proposed", async () => {
		const store = new EditorStore(before);
		const first = start(store, [setOf(false)]);
		first.session.take(first.session.view.groups[0].key, "a");
		const again = new EditorStore(saved(store.state.blocks));
		const { session } = start(again, [], { held: first.session.held() });
		await settled();
		expect(asked(session)).toEqual([]);
		expect(wordsOf(again.state.blocks)[0]).toBe("a: ONE");
	});

	it("also when another one shows its own first", async () => {
		const store = new EditorStore(before);
		const first = start(store, [setOf(true)]);
		const was = asked(first.session);
		first.session.take(first.session.view.groups[0].key, "a");
		const held = saved(first.session.held());
		const again = new EditorStore(saved(store.state.blocks));
		const other = {
			id: "o",
			changes: makeChanges([before[1]], [text("b", "TWO")]),
		};
		const one = start(again, [other], { held });
		const { session, told } = start(again, [other, setOf(true)], {
			held,
			previous: one.session,
		});
		await settled();
		expect(told).toEqual([]);
		expect(asked(session)).toEqual(["o b ", ...was].sort());
		expect(wordsOf(again.state.blocks)).toEqual(wordsOf(before));
	});
});

/** A small generator: the same numbers for the same seed. */
function numbers(seed: number) {
	let state = seed * 2654435761;
	return (n: number) => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
	};
}

/** By the block: which of them are one, only because they are neighbours, is not kept. */
const due = (session: ReviewSession) =>
	session.view.groups
		.flatMap(({ set, items }) =>
			items
				.flatMap((item) => item.with ?? [item])
				.map(
					({ set: { id }, change, edited }) =>
						`${set.id === "own" ? "own" : id} ${(change.before ?? change.after)?.id} ${edited ?? false}`,
				),
		)
		.sort();

it("ends as if the page had stayed, whatever was proposed, decided and written", async () => {
	const wrong: string[] = [];
	for (let seed = 1; seed <= 1200 && wrong.length < 3; seed++) {
		const below = numbers(seed);
		const blocks = Array.from({ length: 3 + below(6) }, (_, i) =>
			text(`p${i}`, `text ${i} there`),
		);
		const propose = (id: string): ReviewSet => {
			const next = [...blocks];
			for (let i = 0; i < 1 + below(4); i++) {
				const at = below(next.length);
				const kind = below(4);
				if (kind === 0)
					next.splice(at, 0, text(`${id}n${i}`, `new ${id} ${i}`));
				else if (kind === 1 && next.length > 2) next.splice(at, 1);
				else if (kind === 2)
					next.splice(below(next.length), 0, ...next.splice(at, 1));
				else
					next[at] = text(
						next[at].id,
						`${wordsOf([next[at]])[0].slice(4)} ${id}`,
					);
			}
			const together = below(2) === 0;
			return {
				id,
				changes: makeChanges(blocks, next).map((change) =>
					together ? { ...change, group: "together" } : change,
				),
			};
		};
		let sets = [propose("s"), propose("t")].filter(
			({ changes }) => changes.length,
		);
		const store = new EditorStore(blocks);
		const { session, told } = start(store, sets);
		if (below(2) && session.view.groups.length > 1)
			session.decide(below(2) === 0, session.view.groups[0].key);
		const some = session.view.groups.filter(
			({ set, conflict, items }) =>
				set.id !== "own" &&
				!conflict &&
				items.some(({ change }) => change.after),
		);
		if (!some.length) continue;
		const group = some[below(some.length)];
		const item = group.items.filter(({ change }) => change.after)[0];
		const id = (item.change.before ?? item.change.after)?.id as string;
		session.take(group.key, id);
		const writes = below(2) === 0 && store.get(id);
		if (writes) write(store, id, `mine ${seed}`);
		const page = saved(store.state.blocks);
		const held = saved(session.held());
		// What the host still has to ask about.
		const said = new Set(
			told.flatMap(({ set, changes }) =>
				changes.map((change) => `${set} ${change}`),
			),
		);
		sets = sets
			.map((set) => ({
				...set,
				changes: set.changes.filter(
					(change) => !said.has(`${set.id} ${change.id}`),
				),
			}))
			.filter(({ changes }) => changes.length);
		const again = new EditorStore(page);
		const reopened = start(again, saved(sets), { held });
		await settled();
		store.setActive(null);
		await settled();
		const is = [...wordsOf(again.state.blocks), ...due(reopened.session)].join(
			"\n",
		);
		const should = [...wordsOf(store.state.blocks), ...due(session)].join("\n");
		if (is !== should || reopened.told.length)
			wrong.push(
				`seed ${seed} ${writes ? "written" : ""}\nis\n${is}\nshould\n${should}\ntold ${JSON.stringify(reopened.told)}`,
			);
		session.dispose();
		reopened.session.dispose();
	}
	expect(wrong.join("\n\n")).toBe("");
});

describe("what is kept", () => {
	const one = (id: string, set = "s"): HeldChange => ({
		id,
		group: "g",
		from: [{ set, change: "1" }],
		before: text(id, "was"),
		place: [null],
		after: text(id, "is"),
	});
	const storage = createEditorStorage(memoryDriver());
	const of = (doc: string) =>
		storage.collection("review/held", { doc, read: readHeld });

	it("is there at once, goes later, and only when its set is known", async () => {
		const held = new HeldChanges("x", of("x"));
		await held.load();
		held.keep([one("a"), one("b", "t")], new Set(["s", "t"]));
		await vi.advanceTimersByTimeAsync(0);
		expect((await of("x").all()).map(({ key }) => key)).toEqual(["a", "b"]);
		held.keep([], new Set(["s"]));
		expect(held.entries.map(({ id }) => id)).toEqual(["b"]);
		await vi.advanceTimersByTimeAsync(100);
		expect(await of("x").all()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(5000);
		expect((await of("x").all()).map(({ key }) => key)).toEqual(["b"]);
	});
	it("stays when the editor goes", async () => {
		const held = new HeldChanges("y", of("y"));
		await held.load();
		held.keep([one("a")], new Set(["s"]));
		held.end();
		held.keep([], new Set(["s"]));
		await vi.advanceTimersByTimeAsync(5000);
		const next = new HeldChanges("y", of("y"));
		await next.load();
		expect(next.entries).toEqual([one("a")]);
	});
	it("is nothing where it is broken", () => {
		for (const value of [
			null,
			1,
			{},
			{ ...one("a"), from: [] },
			{ ...one("a"), after: 3 },
		])
			expect(readHeld(value)).toBeNull();
	});
});
