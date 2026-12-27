import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../model/types";
import { makeChanges, type ReviewChange } from "../../review/changes";
import type { ReviewSet } from "../../review/types";
import { EditorStore } from "../../store/store";
import {
	Follower,
	type FollowPlace,
	lettersIn,
	paceFor,
	startOf,
	timingFor,
} from "./follow";
import { ReviewSession } from "./session";

/*
 * Which change one is taken to next, for how long, and what ends it. The page
 * is a column of places, each at a height; one sees a part of it.
 */

const text = (id: string, words: string): Block => ({
	id,
	type: "paragraph",
	props: {},
	content: [{ text: words }],
});
const change = (id: string, words = "new"): ReviewChange => ({
	id,
	group: id,
	before: text(id, "old"),
	after: text(id, words),
	place: [null],
});

/** What one sees of the page. */
const VIEW = 600;
const SCROLL_MS = 300;

/** A page with a follower; `at`: how far down each place is. */
function page() {
	const at = new Map<string, number>();
	const words = new Map<string, string>();
	const log: string[] = [];
	/** Places further down in a long one, still to be read. */
	const more = new Map<string, number>();
	const state = {
		top: 0,
		ready: true,
		writes: false,
		/** So much at the bottom is behind a card once something is looked at. */
		card: 0,
		covered: 0,
		changed: 0,
	};
	const later = (run: () => void, ms: number) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	};
	const inView = (key: string) => {
		const y = (at.get(key) ?? Number.NaN) - state.top;
		return y >= 0 && y <= VIEW - state.covered;
	};
	const follower = new Follower({
		ready: () => state.ready,
		writes: () => state.writes,
		sight: () => ({
			reads: inView,
			sees: inView,
			ahead: (key) => (at.get(key) ?? 0) >= state.top,
		}),
		still: (run) => later(run, 100),
		go: (key, pace, done) =>
			later(() => {
				state.top = Math.max(0, (at.get(key) ?? 0) - 100);
				log.push(`to ${key}`);
				done();
			}, SCROLL_MS * pace),
		rest: (key) => {
			const left = more.get(key) ?? 0;
			if (left) more.set(key, left - 1);
			return left > 0;
		},
		turnTo: () => {
			state.covered = state.card;
		},
		arrive: (keys) => {
			log.push(keys.join("+"));
		},
		after: later,
		now: () => Date.now(),
		changed: () => {
			state.changed++;
		},
		ended: () => {
			log.push("ended");
		},
	});
	const places = (): FollowPlace[] =>
		[...at]
			.sort(([, a], [, b]) => a - b)
			.map(([key]) => ({
				key,
				place: key,
				change: change(key, words.get(key)),
			}));
	return {
		follower,
		state,
		log,
		more,
		/** Changes come, or say something else. */
		come(more: Record<string, number>, says?: string) {
			for (const [key, y] of Object.entries(more)) {
				at.set(key, y);
				if (says) words.set(key, says);
			}
			follower.update(places());
		},
		goes(...keys: string[]) {
			for (const key of keys) at.delete(key);
			follower.update(places());
		},
	};
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("where in a long block something changes", () => {
	const code = (words: string): Block => ({
		id: "c",
		type: "code",
		props: { language: "js", code: words },
	});
	const lines = (at?: number) =>
		Array.from({ length: 10 }, (_, i) => (i === at ? "new" : `l${i}`)).join(
			"\n",
		);

	it("is told by the line of a code block", () => {
		expect(startOf(code(lines()), code(lines(7)))).toBeCloseTo(0.7);
		expect(startOf(code(lines()), code(lines(0)))).toBe(0);
	});

	it("is the end, where something was added there", () => {
		expect(startOf(code(lines()), code(`${lines()}\nmore`))).toBe(1);
		expect(startOf(text("a", "abcd"), text("a", "abXd"))).toBeCloseTo(0.5);
		expect(startOf(text("a", ""), text("a", "new"))).toBe(0);
	});
});

describe("going from one change to the next", () => {
	it("goes through a long one before it goes on", () => {
		const { log, come, more } = page();
		more.set("a", 2);
		come({ a: 100, b: 2000 });
		vi.runAllTimers();
		expect(log.filter((each) => each.startsWith("to"))).toEqual([
			"to a",
			"to a",
			"to b",
		]);
	});

	it("does not go on in a long one while nothing of the text is to be seen", () => {
		const { log, come, more, state, follower } = page();
		more.set("a", 1);
		come({ a: 100, b: 2000 });
		vi.advanceTimersByTime(100);
		state.ready = false;
		vi.advanceTimersByTime(60_000);
		expect(log.filter((each) => each.startsWith("to"))).toEqual([]);
		state.ready = true;
		follower.moved();
		vi.runAllTimers();
		expect(log).toContain("to b");
	});

	it("goes from the top down, and what is in view together is one stop", () => {
		const { log, come } = page();
		come({ a: 100, b: 300, c: 1500, d: 1700, e: 4000 });
		vi.runAllTimers();
		expect(log).toEqual(["a+b", "to c", "c+d", "to e", "e"]);
	});

	it("does not wait until all have moved in, nor leaves before they can be read", () => {
		const { log, come } = page();
		come({ a: 100, b: 2000 });
		vi.advanceTimersByTime(100);
		expect(log).toEqual(["a"]);
		vi.advanceTimersByTime(900);
		expect(log).toEqual(["a"]);
		vi.advanceTimersByTime(600);
		expect(log).toEqual(["a", "to b", "b"]);
	});

	it("goes to what came above after what is below", () => {
		const { log, come } = page();
		come({ a: 2000, b: 4000 });
		vi.advanceTimersByTime(500);
		expect(log).toEqual(["to a", "a"]);
		come({ up: 100, c: 6000 });
		vi.runAllTimers();
		expect(log.slice(2)).toEqual(["to b", "b", "to c", "c", "to up", "up"]);
	});

	it("shows what comes into view while one is there, and stays for it", () => {
		const { log, come } = page();
		come({ a: 100, z: 3000 });
		vi.advanceTimersByTime(900);
		come({ b: 200 });
		vi.advanceTimersByTime(900);
		expect(log).toEqual(["a", "b"]);
		vi.runAllTimers();
		expect(log).toEqual(["a", "b", "to z", "z"]);
	});

	it("is not kept waiting by one that comes after the other", () => {
		const { log, come } = page();
		for (let i = 0; i < 20; i++) {
			come({ [`c${i}`]: 100 + i });
			vi.advanceTimersByTime(60);
		}
		expect(log[0]).toMatch(/^c0/);
	});

	it("visits nothing twice, but for what changed anew", () => {
		const { log, come } = page();
		come({ a: 100, b: 2000 });
		vi.runAllTimers();
		come({});
		vi.runAllTimers();
		expect(log).toEqual(["a", "to b", "b"]);
		come({ a: 100 }, "something else");
		vi.runAllTimers();
		expect(log.slice(3)).toEqual(["to a", "a"]);
	});

	it("knows what it was at when one more above it gives that another id", () => {
		const { log, follower } = page();
		const at = (id: string, block: string): FollowPlace => ({
			key: id,
			place: id,
			change: {
				...change(id),
				before: text(block, "old"),
				after: text(block, "new"),
			},
		});
		follower.update([at("c1", "far")]);
		vi.runAllTimers();
		const seen = log.length;
		follower.update([at("c1", "near"), at("c2", "far")]);
		vi.runAllTimers();
		expect(log.slice(seen).join()).toContain("c1");
		expect(log.slice(seen).join()).not.toContain("c2");
	});

	it("does not count what the card at the bottom covers", () => {
		const { log, come, state } = page();
		state.card = 300;
		come({ a: 100, b: 500 });
		vi.runAllTimers();
		expect(log).toEqual(["a", "to b", "b"]);
	});

	it("goes on when the one it is on its way to is gone", () => {
		const { log, come, goes } = page();
		come({ a: 2000, b: 5000 });
		vi.advanceTimersByTime(150);
		goes("a");
		vi.runAllTimers();
		expect(log[log.length - 1]).toBe("b");
		expect(log).not.toContain("a");
	});

	it("waits while nobody can see the page", () => {
		const { log, come, state, follower } = page();
		come({ a: 100, b: 2000, c: 4000 });
		vi.advanceTimersByTime(200);
		state.ready = false;
		vi.advanceTimersByTime(60_000);
		expect(log).toEqual(["a"]);
		state.ready = true;
		follower.back();
		vi.advanceTimersByTime(300);
		expect(log).toEqual(["a"]);
		vi.runAllTimers();
		expect(log).toEqual(["a", "to b", "b", "to c", "c"]);
	});

	it("does not take a minute for thirty of them", () => {
		const { log, come } = page();
		const from = Date.now();
		come(
			Object.fromEntries(
				Array.from({ length: 30 }, (_, i) => [`c${i}`, i * 2000]),
			),
		);
		vi.runAllTimers();
		expect(log.filter((each) => each.startsWith("to "))).toHaveLength(29);
		expect(Date.now() - from).toBeLessThan(40_000);
	});
});

describe("the user goes elsewhere", () => {
	it("ends at once, also on the way, and says how many are left", () => {
		const { log, come, follower, state } = page();
		come({ a: 100, b: 2000, c: 4000 });
		vi.advanceTimersByTime(1300);
		expect(follower.left).toBe(0);
		follower.end();
		vi.runAllTimers();
		expect(log).toEqual(["a", "ended"]);
		expect(follower.left).toBe(2);
		expect(state.changed).toBe(1);
		expect(follower.holds("b")).toBe(false);
	});

	it("goes on from where one is when asked to", () => {
		const { log, come, follower, state } = page();
		come({ a: 100, b: 2000, c: 4000 });
		vi.advanceTimersByTime(200);
		follower.end();
		state.top = 3000;
		follower.resume();
		expect(follower.left).toBe(0);
		vi.runAllTimers();
		expect(log).toEqual(["a", "ended", "to c", "c", "to b", "b"]);
	});

	it("counts down what one gets to by oneself", () => {
		const { come, follower, state } = page();
		come({ a: 100, b: 2000, c: 4000 });
		vi.advanceTimersByTime(200);
		follower.end();
		state.top = 1900;
		follower.moved();
		expect(follower.left).toBe(1);
		state.top = 3900;
		follower.moved();
		expect(follower.left).toBe(0);
	});

	it("stays ended when more come, until all were dealt with", () => {
		const { log, come, goes, follower } = page();
		come({ a: 100, b: 2000 });
		vi.advanceTimersByTime(200);
		follower.end();
		come({ c: 4000 });
		vi.runAllTimers();
		expect(log).toEqual(["a", "ended"]);
		expect(follower.left).toBe(2);
		goes("a", "b", "c");
		expect(follower.left).toBe(0);
		come({ d: 3000 });
		vi.runAllTimers();
		expect(log.slice(2)).toEqual(["to d", "d"]);
	});

	it("asked for anew, it goes to what comes from then on", () => {
		const { log, come, follower } = page();
		come({ a: 100, b: 2000 });
		vi.advanceTimersByTime(200);
		follower.end();
		follower.begin([{ key: "b", place: "b", change: change("b") }]);
		come({ c: 4000 });
		vi.runAllTimers();
		expect(log).toEqual(["a", "ended", "to c", "c"]);
	});

	it("does not begin while someone writes", () => {
		const { log, come, follower, state } = page();
		state.writes = true;
		come({ a: 2000 });
		vi.runAllTimers();
		expect(log).toEqual([]);
		expect(follower.left).toBe(1);
	});

	it("does not move while the page has to stay, and goes on after that", () => {
		const { log, come, follower } = page();
		come({ a: 100, b: 2000 });
		vi.advanceTimersByTime(200);
		follower.hold(true);
		come({ c: 4000 });
		vi.runAllTimers();
		expect(log).toEqual(["a"]);
		expect(follower.left).toBe(2);
		follower.hold(false);
		come({});
		vi.runAllTimers();
		expect(log).toEqual(["a", "to b", "b", "to c", "c"]);
	});

	it("counts changes that are one place once", () => {
		const { follower } = page();
		follower.end();
		const one = ["a", "b"].map((key) => ({
			key,
			place: "same",
			change: change(key),
		}));
		follower.update(one);
		follower.end();
		expect(follower.left).toBe(1);
	});
});

describe("how long one stays", () => {
	it("longer for more text, within bounds, and shorter when many wait", () => {
		const stay = (letters: number, left = 0) =>
			timingFor(1, letters, left).stay;
		expect(stay(10)).toBeGreaterThanOrEqual(900);
		expect(stay(10)).toBeLessThanOrEqual(1400);
		expect(stay(120)).toBeGreaterThan(stay(10));
		expect(stay(100_000)).toBe(stay(5000));
		expect(stay(10, 30)).toBeLessThan(stay(10));
		expect(paceFor(1000)).toBe(paceFor(14));
	});

	it("never leaves before the last one is there to be read", () => {
		for (const count of [1, 3, 12, 60])
			for (const left of [0, 8, 50]) {
				const { wait, turn, stay } = timingFor(count, 0, left);
				expect(stay).toBeGreaterThan(wait + (count - 1) * turn + 300);
			}
	});

	it("counts only what is different", () => {
		const one = (before: string, after: string) =>
			lettersIn({
				...change("a"),
				before: text("a", before),
				after: text("a", after),
			});
		expect(one("on Monday, I think", "on Friday, I think")).toBe(3);
		expect(one("same", "same")).toBe(0);
		expect(one("", "all of it")).toBe(9);
	});
});

describe("the changes themselves", () => {
	const blocks = ["a", "b", "c"].map((id) => text(id, `words of ${id}`));
	const start = (guide: {
		holds(key: string): boolean;
		end(): void;
		saw(): void;
	}) => {
		vi.stubGlobal("matchMedia", () => ({ matches: false }));
		const after = [
			text("a", "other words"),
			blocks[1],
			text("new", "Something new"),
			text("c", "other words"),
		];
		const set: ReviewSet = { id: "s", changes: makeChanges(blocks, after) };
		return new ReviewSession(
			new EditorStore(blocks),
			[set],
			{},
			() => {},
			(run) => run(),
			(run) => {
				run();
				return () => {};
			},
			() => () => true,
			() => () => {},
			false,
			undefined,
			guide,
		);
	};

	it("appear when one is taken to them, not before", () => {
		const session = start({ holds: () => true, end() {}, saw() {} });
		vi.runAllTimers();
		expect(session.stops.map(({ ends }) => ends[0])).toEqual([
			["a", "modified"],
			["b", "after"],
			["c", "modified"],
		]);
		expect(session.view.rows.size).toBe(0);
		expect(session.view.coming.size).toBe(0);
		const [first, second] = session.stops.map(({ item }) => item.key);
		expect(session.come([first], 400, 100)).toEqual([]);
		expect([...session.view.coming.keys()]).toEqual(["a"]);
		vi.advanceTimersByTime(400);
		expect([...session.view.rows.keys()]).toEqual(["a"]);
		session.turnTo(second);
		expect(session.view.spot?.item.key).toBe(second);
		// Nothing asks for the focus, or to be scrolled to.
		expect(session.arrive()).toBe(false);
		session.dispose();
	});

	it("to decide, or to go to one, ends it", () => {
		const end = vi.fn();
		const session = start({ holds: () => true, end, saw() {} });
		session.step(1);
		expect(end).toHaveBeenCalled();
		end.mockClear();
		session.decide(false);
		expect(end).toHaveBeenCalled();
		session.dispose();
	});
});
