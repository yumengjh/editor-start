import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextAct } from "../../../../../src/components/trial/acts";
import { propose as ofTrial } from "../../../../../src/components/trial/asks";
import { notes } from "../../../../../src/components/trial/notes";
import { parseMarkdown } from "../../index";
import type { Block } from "../../model/types";
import { makeChanges, type ReviewChange } from "../../review/changes";
import type { ReviewSet } from "../../review/types";
import { EditorStore } from "../../store/store";
import { type ReviewGroup, type ReviewItem, ReviewSession } from "./session";

/*
 * What one sees stays where it is. Whatever was proposed and by however many:
 * to decide on one place changes that place, and nothing else goes anywhere.
 * Random documents, proposals and decisions; a failure names its seed.
 */

/** A small generator: the same numbers for the same seed. */
function numbers(seed: number) {
	let state = seed * 2654435761;
	const next = () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		below: (n: number) => Math.floor(next() * n),
		pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
		chance: (p: number) => next() < p,
	};
}
type Random = ReturnType<typeof numbers>;

const text = (id: string, words: string): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text: words }],
});
const wordsOf = (block: Block) =>
	(block.content as { text: string }[]).map((run) => run.text).join("");
const table = (id: string): Block => ({
	id,
	type: "table",
	props: {
		rows: [0, 1, 2].map((row) =>
			[0, 1, 2].map((column) => [{ text: `${id} ${row} ${column}` }]),
		),
		align: [],
	},
});
/** What a document starts with: mostly text, some to-dos, and tables. */
function some(random: Random, id: string, i: number): Block {
	const kind = random.below(8);
	if (kind === 0) return table(id);
	if (kind < 3)
		return { ...text(id, `do ${i}`), type: "todo", props: { checked: false } };
	return text(id, `text ${i} of what is there`);
}
/** Other words, a to-do that is done, or another cell, row or column. */
function changed(random: Random, block: Block, by: string): Block {
	const next = structuredClone(block) as Block;
	if (block.type === "table") {
		const rows = next.props.rows as { text: string }[][][];
		const row = random.below(rows.length);
		const column = random.below(rows[0].length);
		const kind = random.below(5);
		if (kind === 0 && rows.length > 2) rows.splice(row, 1);
		else if (kind === 1 && rows[0].length > 2)
			for (const cells of rows) cells.splice(column, 1);
		else if (kind === 2)
			rows.splice(
				row + 1,
				0,
				rows[0].map((_, i) => [{ text: `${by} row ${i}` }]),
			);
		else rows[row][column] = [{ text: `${by} cell` }];
		return next;
	}
	if (block.type === "todo" && random.chance(0.4)) {
		next.props.checked = !next.props.checked;
		return next;
	}
	if (!Array.isArray(block.content)) {
		// Code, or a formula.
		const key = Object.keys(block.props).find(
			(each) => typeof block.props[each] === "string",
		);
		if (key) next.props[key] = `${block.props[key]}\n${by}`;
		return next;
	}
	const words = wordsOf(block).split(" ");
	const at = random.below(words.length);
	const kind = random.below(4);
	if (kind === 0) words.unshift(by);
	else if (kind === 1) words.push("by", by);
	else if (kind === 2 || words.length < 3) words[at] = `${words[at]}-${by}`;
	else words.splice(at, 1);
	next.content = [{ text: words.join(" ") }];
	return next;
}

let made = 0;
/** One set of changes, of one to four kinds, as an agent would send it. */
function propose(random: Random, blocks: readonly Block[]): ReviewSet {
	const next = structuredClone(blocks) as Block[];
	const id = `s${++made}`;
	const times = 1 + random.below(4);
	for (let i = 0; i < times; i++) {
		const at = random.below(next.length);
		const kind = random.below(5);
		if (kind === 0) {
			const count = 1 + random.below(3);
			const more = Array.from({ length: count }, (_, n) =>
				text(`${id}n${i}${n}`, `new ${id} ${i} ${n}`),
			);
			next.splice(random.below(next.length + 1), 0, ...more);
		} else if (kind === 1 && next.length > 2) next.splice(at, 1);
		else if (kind === 2) {
			const [block] = next.splice(at, 1);
			next.splice(random.below(next.length + 1), 0, block);
		} else {
			next[at] = changed(random, next[at], id);
		}
	}
	const together = random.chance(0.25);
	const changes = makeChanges(blocks, next).map((change) =>
		together ? { ...change, group: "together" } : change,
	);
	return { id, by: id, changes };
}

/**
 * What is on the page, from the top: `b:` a block, `g:` something shown between
 * two. What is in conflict with a block belongs to that block, wherever it is.
 */
function drawn(session: ReviewSession, store: EditorStore): string[] {
	return store.state.blocks.flatMap(({ id }) => {
		const row = session.view.rows.get(id);
		return [...places(row?.before), `b:${id}`, ...places(row?.after)];
	});
}
const places = (items: readonly ReviewItem[] = []) =>
	items
		.filter(({ fit }) => fit.state !== "conflict")
		.map(({ key }) => `g:${key}`);
const partsOf = (group: ReviewGroup): ReviewItem[] =>
	group.items.flatMap((item) => [...(item.with ?? [item])]);

/** The page as it has to be after that decision. */
function expected(
	before: readonly string[],
	accepted: boolean,
	group: ReviewGroup,
	rivals: readonly ReviewGroup[],
): string[] {
	const gone = new Set<string>();
	const becomes = new Map<string, string>();
	for (const { key } of rivals.flatMap(partsOf)) gone.add(`g:${key}`);
	for (const { key, change } of partsOf(group)) {
		const id = (change.before ?? change.after)?.id;
		if (!accepted) gone.add(`g:${key}`);
		else if (!change.after) gone.add(`b:${id}`);
		else if (before.includes(`g:${key}`)) {
			// Where it was shown is where it is.
			gone.add(`b:${id}`);
			becomes.set(`g:${key}`, `b:${id}!`);
		}
	}
	return before
		.filter((each) => !gone.has(each))
		.map((each) => (becomes.get(each) ?? each).replace("!", ""));
}

function start(
	store: EditorStore,
	sets: ReviewSet[],
	writes: boolean,
	previous?: ReviewSession,
	wait = true,
) {
	previous?.dispose(true);
	const session = new ReviewSession(
		store,
		sets,
		{},
		() => {},
		(change) => change(),
		(run) => {
			run();
			return () => {};
		},
		() => () => true,
		() => () => {},
		writes ? {} : false,
		previous,
	);
	if (wait) vi.runAllTimers();
	return session;
}

/** Where a run begins, and what an agent proposes later. */
interface Source {
	blocks: Block[];
	first: ReviewSet[];
	more(now: Block[], session: ReviewSession): ReviewSet | null;
}
const anything = (random: Random): Source => {
	const count = 3 + random.below(7);
	const blocks = Array.from({ length: count }, (_, i) =>
		some(random, `p${i}`, i),
	);
	return {
		blocks,
		first: [propose(random, blocks)],
		more: (now) => propose(random, now),
	};
};
/** The notes of the trial page, and the AI that is not one there. */
const trial = (random: Random): Source => {
	vi.spyOn(Math, "random").mockImplementation(() => random.below(1e9) / 1e9);
	const note = random.pick(notes);
	const blocks = parseMarkdown(note.text);
	const nowhere = { querySelector: () => null } as unknown as Element;
	const more: Source["more"] = (now, session) => {
		const due = session.view.groups.flatMap(partsOf);
		const next = nextAct(
			now,
			due.map(({ change }) => change),
			nowhere,
		);
		return next && { id: `s${++made}`, by: "AI", changes: next.changes };
	};
	const first = note.asks.map((ask) => ({
		...ofTrial(blocks, ask),
		id: `s${++made}`,
	}));
	return { blocks, first, more };
};

/** Runs one; the way it went, up to where it is wrong. `writes`: the person does something as well. */
async function run(
	seed: number,
	writes: boolean,
	from: (random: Random) => Source = anything,
): Promise<string | null> {
	const random = numbers(seed);
	made = 0;
	const { blocks, first, more } = from(random);
	const store = new EditorStore(blocks);
	let sets = first;
	let session = start(store, sets, writes);
	const log = [`${store.state.blocks.map(({ id }) => id)}`, ...sets.map(tell)];
	const fail = (what: string, ...more: string[]) =>
		[`seed ${seed}`, ...log, what, ...more].join("\n");
	const same = (is: string[], should: string[], what: string) => {
		const [here, there] = [new Set(is), new Set(should)];
		const a = is.filter((each) => there.has(each)).join(" ");
		const b = should.filter((each) => here.has(each)).join(" ");
		const lost = should.filter((each) => each[0] === "b" && !here.has(each));
		// An empty document gets an empty line.
		const extra =
			store.state.blocks.length > 1 &&
			is.some((each) => each[0] === "b" && !there.has(each));
		return a === b && !lost.length && !extra
			? null
			: fail(what, `is     ${is.join(" ")}`, `should ${should.join(" ")}`);
	};
	/** What each block says. */
	const says = () =>
		new Map(
			store.state.blocks.map(({ id, type, props, content }) => [
				id,
				JSON.stringify([type, props, content]),
			]),
		);
	/** That these say what they said, but for some. */
	const kept = (was: Map<string, string>, but: Set<string>, what: string) => {
		for (const [id, now] of says()) {
			const then = was.get(id);
			if (then !== undefined && then !== now && !but.has(id))
				return fail(`${what}: ${id}`, `is     ${now}`, `should ${then}`);
		}
		return null;
	};
	/** How it was before each of the last decisions. */
	let past: Array<{ page: string[]; says: Map<string, string> }> = [];
	const backTo = (n: number, what: string) => {
		const then = past[n - 1];
		past = past.slice(n);
		return (
			same(drawn(session, store), then.page, what) ??
			kept(then.says, new Set(), what)
		);
	};
	for (let turn = 0; turn < 20; turn++) {
		await Promise.resolve();
		const before = drawn(session, store);
		const said = says();
		const what = random.below(14);
		if (what < 3 && sets.length < 12) {
			const set = more(store.state.blocks, session);
			if (!set) continue;
			past = [];
			sets = [...sets, set];
			// The host leaves out what was decided, or not.
			if (random.chance(0.7)) {
				const due = new Set(
					session.view.groups.flatMap(partsOf).map(({ key }) => key),
				);
				sets = sets
					.map((each) => ({
						...each,
						changes: each.changes.filter(
							({ id }) => each === set || due.has(`${each.id}\u0000${id}`),
						),
					}))
					.filter(({ changes }) => changes.length);
			}
			log.push(tell(set));
			session = start(store, sets, writes, session);
			const is = drawn(session, store).filter(
				(each) => !each.startsWith(`g:${set.id}\u0000`),
			);
			const wrong =
				same(is, before, "more came") ?? kept(said, new Set(), "more came");
			if (wrong) return wrong;
			continue;
		}
		if (what === 9 && session.view.steps.length) {
			// As many as one likes at once.
			const n = 1 + random.below(Math.min(4, session.view.steps.length));
			session.takeBack(n);
			vi.runAllTimers();
			log.push(`take back ${n}: ${drawn(session, store).join(" ")}`);
			const wrong = past.length >= n ? backTo(n, `${n} taken back`) : null;
			if (wrong) return wrong;
			if (!wrong && past.length < n) past = [];
			continue;
		}
		if (what === 10 && writes) {
			past = [];
			const { blocks } = store.state;
			const at = random.below(blocks.length);
			const next = [...blocks];
			const kind = random.below(5);
			if (kind === 0) next.splice(at + 1, 0, text(`w${turn}`, `mine ${turn}`));
			else if (kind === 1 && blocks.length > 2) next.splice(at, 1);
			else if (kind === 2) {
				const [block] = next.splice(at, 1);
				next.splice(random.below(next.length + 1), 0, block);
			} else next[at] = changed(random, next[at], `mine${turn}`);
			store.commit(next);
			vi.runAllTimers();
			log.push(
				`write ${["new after", "delete", "move", "in", "in"][kind]} ${blocks[at].id}`,
			);
			if (kind === 2) continue;
			// What is proposed stays in order, and so does the text.
			const wrong = same(
				drawn(session, store).filter(
					(each) => each[0] === "g" || before.includes(each),
				),
				before.filter(
					(each) => each[0] === "g" || store.indexOf(each.slice(2)) >= 0,
				),
				"written",
			);
			if (wrong) return wrong;
			continue;
		}
		if (what === 11 && store.state.canUndo) {
			const redo = store.state.canRedo && random.chance(0.4);
			past = [];
			if (redo) store.redo();
			else store.undo();
			vi.runAllTimers();
			log.push(redo ? "redo" : "undo");
			// There and back again.
			if (redo) store.undo();
			else store.redo();
			vi.runAllTimers();
			const wrong = kept(said, new Set(), "undone and redone");
			if (wrong) return wrong;
			continue;
		}
		if (what === 12 && random.chance(0.3) && session.view.groups.length) {
			const yes = random.chance(0.6);
			const due = session.view.groups.flatMap((group) =>
				group.set.id === "own"
					? group.items.map(({ change }) => change.id)
					: [],
			);
			log.push(yes ? "accept all" : "reject all");
			const steps = session.view.steps.length;
			session.decide(yes, "all");
			vi.runAllTimers();
			if (!yes && session.view.groups.some(({ set }) => set.id !== "own"))
				return fail("not all were turned down");
			if (!yes) {
				const wrong = kept(said, new Set(due), "turned down");
				if (wrong) return wrong;
			}
			if (session.view.steps.length === steps) continue;
			past = [{ page: before, says: said }, ...past];
			if (random.chance(0.6)) {
				session.takeBack(1);
				vi.runAllTimers();
				const wrong = backTo(1, "all taken back");
				if (wrong) return wrong;
				log.push("take back");
			}
			continue;
		}
		if (what === 13) {
			// In what an AI proposes, before saying yes or no.
			const some = session.view.groups.filter(
				({ set, conflict, items }) =>
					set.id !== "own" && !conflict && items.some((i) => i.change.after),
			);
			if (!some.length) continue;
			past = [];
			// What the caret has left before is let go of when it leaves again.
			store.setActive(store.state.blocks[0].id);
			store.setActive(null);
			await Promise.resolve();
			vi.runAllTimers();
			if (drawn(session, store).join() !== before.join()) continue;
			const group = random.pick(some);
			const item = random.pick(group.items.filter((i) => i.change.after));
			const id = (item.change.before ?? item.change.after)?.id as string;
			const steps = writes && random.chance(0.6);
			log.push(`${steps ? "write in" : "look into"} ${item.key}`);
			session.take(group.key, id);
			vi.runAllTimers();
			const ids = new Set(
				partsOf(group).map((i) => (i.change.before ?? i.change.after)?.id),
			);
			const at = store.indexOf(id);
			if (at < 0) return fail("not there to write in");
			const page = drawn(session, store).filter(
				(each) => !each.startsWith("g:own") && !ids.has(each.slice(2)),
			);
			const wrong =
				same(
					page,
					before.filter((each) => page.includes(each)),
					"written in",
				) ?? kept(said, ids as Set<string>, "written in");
			if (wrong) return wrong;
			if (steps) {
				const next = [...store.state.blocks];
				next[at] = changed(random, next[at], `into${turn}`);
				store.commit(next);
				vi.runAllTimers();
			}
			store.setActive(null);
			// It is let go once the caret is elsewhere, not at the same moment.
			await Promise.resolve();
			vi.runAllTimers();
			if (!steps) {
				const left =
					same(drawn(session, store), before, "left again") ??
					kept(said, new Set(), "left again");
				if (left) return left;
			}
			continue;
		}
		const { groups } = session.view;
		if (!groups.length) break;
		const group = random.pick(groups);
		const accepted = random.chance(0.65);
		if (group.conflict && accepted) continue;
		const mine = group.set.id === "own";
		const rivals = accepted
			? groups.filter(({ key }) => group.rivals.includes(key))
			: [];
		const should = expected(before, accepted, group, rivals);
		log.push(
			`${accepted ? "accept" : "reject"} ${partsOf(group).map(({ key }) => key)}`,
		);
		const was = store.state.blocks;
		session.decide(accepted, group.key);
		vi.runAllTimers();
		if (mine) {
			// To accept what one wrote changes nothing.
			if (accepted && store.state.blocks !== was) return fail("own changed");
		} else {
			const wrong = same(drawn(session, store), should, "decided");
			if (wrong) return wrong;
		}
		const ids = new Set(
			[group, ...rivals]
				.flatMap(partsOf)
				.map(({ change }) => (change.before ?? change.after)?.id as string),
		);
		const other = kept(said, ids, "decided elsewhere");
		if (other) return other;
		if (!accepted && !mine && store.state.blocks !== was)
			return fail("turned down, and still something changed");
		const left = session.view.groups.map(({ key }) => key);
		if (left.includes(group.key)) return fail("still there");
		past = [{ page: before, says: said }, ...past];
		if (random.chance(0.3)) {
			session.takeBack(1);
			vi.runAllTimers();
			const back = backTo(1, "taken back");
			if (back) return back;
			// Maybe by the name of another that proposed the same.
			const due = new Set(
				session.view.groups
					.flatMap(partsOf)
					.map(({ change }) => (change.before ?? change.after)?.id),
			);
			for (const id of ids) if (!due.has(id)) return fail("not asked again");
			log.push("take back");
		}
	}
	// All at once is what one sees before: nothing is left out without saying so.
	const preview = seesAfter(session, store);
	if (preview) return fail(preview);
	session.dispose();
	return null;
}

/** How it would be, and then it is so. */
function seesAfter(session: ReviewSession, store: EditorStore): string | null {
	session.setLook("after");
	const { outcome, groups } = session.view;
	if (!outcome) return null;
	const should = [...outcome.blocks.keys()].join(" ");
	const told = new Set(outcome.left.map(({ item }) => item.key));
	const blocks = new Set(
		outcome.left.map(
			({ item }) => (item.change.before ?? item.change.after)?.id,
		),
	);
	for (const group of groups) {
		if (outcome.taken.has(group.key)) continue;
		const said = partsOf(group).some(
			({ key, change }) =>
				told.has(key) || blocks.has((change.before ?? change.after)?.id),
		);
		if (!said && !group.items.some(({ key }) => told.has(key)))
			return `left out and not told: ${group.key}`;
	}
	session.decide(true, "all");
	vi.runAllTimers();
	const is = store.state.blocks.map(({ id }) => id).join(" ");
	// An empty document gets an empty line.
	return is === should || !should
		? null
		: `not as shown\nis     ${is}\nshould ${should}`;
}

/** Yes to all that does not exclude another, one by one; in what order must not matter. */
function anyOrder(seed: number): string | null {
	const ends = [1, 2].map((time) => {
		const random = numbers(seed);
		made = 0;
		const { blocks, first, more } = anything(random);
		const store = new EditorStore(blocks);
		const session = start(store, first, false);
		const second = more(blocks, session);
		const both = start(
			store,
			second ? [...first, second] : first,
			false,
			session,
		);
		const free = both.view.groups.every(
			({ rivals, conflict }) => !rivals.length && !conflict,
		);
		const order = numbers(seed * 31 + time);
		while (free) {
			const due = both.view.groups.filter(({ conflict }) => !conflict);
			if (!due.length) break;
			both.decide(true, order.pick(due).key);
			vi.runAllTimers();
		}
		both.dispose();
		return store.state.blocks
			.filter(({ id }) => /^[ps]\d/.test(id))
			.map(({ id }) => id)
			.join(" ");
	});
	return ends[0] === ends[1]
		? null
		: `seed ${seed}\none   ${ends[0]}\nother ${ends[1]}`;
}

function tell({ id, changes }: ReviewSet) {
	const one = ({ id, group, before, after, moved, place }: ReviewChange) =>
		`${id}/${group}${before ? (after ? (moved ? "↕" : "~") : "-") : "+"}${(before ?? after)?.id}@${place.slice(0, 4)}`;
	return `${id}: ${changes.map(one).join("  ")}`;
}

describe("where something is about to appear", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("matchMedia", () => ({ matches: false }));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("is not said again when the next one comes", () => {
		const blocks = ["a", "b", "c"].map((id) => text(id, `words of ${id}`));
		const store = new EditorStore(blocks);
		const sets: ReviewSet[] = [];
		let session: ReviewSession | undefined;
		const coming = () => [...(session?.view.coming.keys() ?? [])];
		// One after the other, each before the one before it has appeared.
		for (const [i, { id }] of blocks.entries()) {
			const after = blocks.map((block) =>
				block.id === id ? text(id, `other words of ${id}`) : block,
			);
			sets.push({ id: `s${i}`, changes: makeChanges(blocks, after) });
			session = start(store, [...sets], false, session, false);
			expect(coming()).toContain(id);
			vi.advanceTimersByTime(1000);
		}
		// The first two have appeared in their time; the last one not yet.
		expect(coming()).toEqual(["c"]);
		vi.advanceTimersByTime(1000);
		expect(coming()).toEqual([]);
		session?.dispose();
	});
});

describe("the order on the page", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("CSS", { escape: (name: string) => name });
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	const all = async (
		writes: boolean,
		times: number,
		from?: (random: Random) => Source,
	) => {
		const wrong: string[] = [];
		for (let seed = 1; seed <= times; seed++) {
			let said: string | null;
			try {
				said = await run(seed, writes, from);
			} catch (error) {
				said = `seed ${seed} threw ${(error as Error).stack}`;
			}
			if (said) wrong.push(said);
		}
		wrong.sort((a, b) => a.length - b.length);
		if (wrong.length)
			throw new Error(
				`${wrong.length} wrong\n${wrong.slice(0, 4).join("\n\n")}`.replaceAll(
					"\u0000",
					"/",
				),
			);
		expect(wrong).toHaveLength(0);
	};

	it("leaves the others where they are when what they follow is deleted", () => {
		// To move one, and to add one, both behind a paragraph that then goes.
		const blocks = ["title", "ask", "lunch", "feel free"].map((id) =>
			text(id, id),
		);
		const [title, ask, lunch, free] = blocks;
		const set = (id: string, next: Block[]): ReviewSet => ({
			id,
			by: id,
			changes: makeChanges(blocks, next),
		});
		const sets = [
			set("moves", [title, ask, free, lunch]),
			set("deletes", [title, lunch, free]),
			set("adds", [title, ask, text("new", "new"), lunch, free]),
		];
		const store = new EditorStore(blocks);
		const session = start(store, sets, false);
		const names = () =>
			drawn(session, store).map((each) => each.split("\u0000")[0]);
		const before = names();
		expect(before).toEqual([
			"b:title",
			"b:ask",
			"g:moves",
			"g:adds",
			"b:lunch",
			"b:feel free",
		]);
		const { key } = session.view.groups.find(
			({ set }) => set.id === "deletes",
		) as ReviewGroup;
		session.decide(true, key);
		vi.runAllTimers();
		expect(names()).toEqual(before.filter((each) => each !== "b:ask"));
		session.takeBack(1);
		vi.runAllTimers();
		expect(names()).toEqual(before);
		session.dispose();
	});
	it("ends the same in whatever order one accepts", () => {
		const wrong: string[] = [];
		for (let seed = 1; seed <= 1500; seed++) {
			const said = anyOrder(seed);
			if (said) wrong.push(said);
		}
		expect(wrong.slice(0, 3).join("\n\n")).toBe("");
	}, 60_000);
	describe("a change that was looked into, and nothing written", () => {
		const settled = async () => {
			await Promise.resolve();
			await Promise.resolve();
			vi.runAllTimers();
		};
		const begin = (writes: boolean) => {
			const blocks = [text("a", "one two"), text("b", "three")];
			const store = new EditorStore(blocks);
			const next = [text("a", "one 2"), blocks[1]];
			const set = { id: "s", by: "AI", changes: makeChanges(blocks, next) };
			const session = start(store, [set], writes);
			return { store, session, set, key: session.view.groups[0].key };
		};
		const asked = (session: ReviewSession) =>
			session.view.groups.map(({ set, items }) => [
				set.id,
				items.length,
				Boolean(items[0].edited),
			]);

		for (const writes of [false, true]) {
			const how = writes ? "" : ", where one's own is not marked";
			it(`is proposed as before, and can be accepted${how}`, async () => {
				const { store, session, key } = begin(writes);
				for (let i = 0; i < 2; i++) {
					session.take(key, "a");
					await settled();
					store.setActive(null);
					await settled();
					expect(asked(session)).toEqual([["s", 1, false]]);
					expect(wordsOf(store.state.blocks[0])).toBe("one two");
				}
				session.decide(true);
				expect(wordsOf(store.state.blocks[0])).toBe("one 2");
				expect(asked(session)).toEqual([]);
			});
			it(`also when more comes as one leaves it${how}`, async () => {
				const { store, session, set, key } = begin(writes);
				session.take(key, "a");
				store.setActive(null);
				const next = start(store, [set], writes, session);
				await settled();
				expect(asked(next)).toEqual([["s", 1, false]]);
				expect(wordsOf(store.state.blocks[0])).toBe("one two");
			});
			it(`also accepted from inside, and taken back${how}`, async () => {
				const { store, session, key } = begin(writes);
				session.take(key, "a");
				session.decide(true);
				store.setActive(null);
				await settled();
				expect(asked(session)).toEqual([]);
				session.takeBack(1);
				await settled();
				expect(asked(session)).toEqual([["s", 1, false]]);
				expect(wordsOf(store.state.blocks[0])).toBe("one two");
			});
		}
	});

	it("only changes where one decides", () => all(false, 3000), 60_000);
	it("also when the person writes, and undoes", () => all(true, 3000), 60_000);
	it(
		"in the notes of the trial page, with the AI there",
		() => all(false, 1500, trial),
		60_000,
	);
	it("and with someone who writes there", () => all(true, 1500, trial), 60_000);
});
