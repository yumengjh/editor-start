import { textOf } from "../../model/inline";
import type { Block } from "../../model/types";
import { blockIdOf, type ReviewChange, sameBlock } from "../../review/changes";
import { tableRows } from "../../versions/canonical";

/*
 * Goes to the changes that come, one place after the other, as one would read
 * them. Which is next, how long one stays and what ends it is here; the page
 * and the clock are given (`following.tsx`), so that it can be tested.
 */

/** Something to go to. */
export interface FollowPlace {
	key: string;
	/** Changes with the same one are one place to the user. */
	place: string;
	change: ReviewChange;
}

/** What can be seen as the page is now. */
export interface FollowSight {
	/** It can be read: all of it, or it begins in view and is long. */
	reads(key: string): boolean;
	/** Some of it is in view: enough to have noticed it. */
	sees(key: string): boolean;
	/** One gets there by reading on, or it is in view. */
	ahead(key: string): boolean;
}

/** What it needs of the page. */
export interface FollowPage {
	/** The changes are shown, and someone may be looking. */
	ready(): boolean;
	/** The caret is in the text. */
	writes(): boolean;
	sight(): FollowSight;
	/** Once the text has come to rest. Returns how to call it off, as all of these. */
	still(run: () => void): () => void;
	/** Scroll there, the faster the smaller `pace` is; `done` is never called before this returns. */
	go(key: string, pace: number, done: () => void): () => void;
	/** What of it can be seen now has been read. Whether there is more, in one that is long. */
	rest(key: string): boolean;
	/** It is the one that is looked at: what is said about it is shown. */
	turnTo(key: string): void;
	/** These appear, the first after `wait`, each of the others `turn` later. */
	arrive(keys: readonly string[], wait: number, turn: number): void;
	after(run: () => void, ms: number): () => void;
	now(): number;
	/** `left` is another one. */
	changed(): void;
	/** The user goes on by themselves. */
	ended(): void;
}

/** As long as one stays at a place, at least and at most. */
const STAY_MS = 1000;
const MOST_MS = 2200;
/** More of them, and more text, take longer: it is glanced over, not read. */
const EACH_MS = 120;
const LETTER_MS = 5;
/** It shows where something appears; then it does, and can be read before it is quite there. */
const COMING_MS = 440;
const READ_MS = 380;
/** They appear one after the other, the last one this much later at most. */
const TURN_MS = 120;
const TURNS_MS = 480;
/** With so many places left it begins to hurry, and with so many it hurries most. */
const FEW = 4;
const MANY = 14;
const HURRY = 0.55;
/** Back at the page, one first finds where one was. */
const BACK_MS = 700;

/** From 1, one after the other in peace, to `HURRY`. */
export const paceFor = (left: number) =>
	1 - (1 - HURRY) * Math.min(1, Math.max(0, (left - FEW) / (MANY - FEW)));

export interface FollowTiming {
	wait: number;
	turn: number;
	stay: number;
}

/** For so many changes at once with that much text, while so many places are left. */
export function timingFor(
	count: number,
	letters: number,
	left: number,
): FollowTiming {
	const pace = paceFor(left);
	const wait = COMING_MS * pace;
	const turn = Math.min(TURN_MS, TURNS_MS / count) * pace;
	const stay = Math.min(
		MOST_MS,
		STAY_MS + (count - 1) * EACH_MS + letters * LETTER_MS,
	);
	return {
		wait,
		turn,
		// The last one has to be there, however much it hurries.
		stay: Math.max(stay * pace, wait + (count - 1) * turn + READ_MS),
	};
}

const wordsIn = (block: Block | undefined): string => {
	if (!block) return "";
	if (Array.isArray(block.content)) return textOf(block.content);
	if (block.type === "code") return String(block.props.code ?? "");
	return (tableRows(block) ?? [])
		.map((row) => row.map(textOf).join(" "))
		.join(" ");
};

/** How many letters are others: between what is the same at both ends. */
export function lettersIn({ before, after }: ReviewChange): number {
	const [a, b] = [wordsIn(before), wordsIn(after)];
	const least = Math.min(a.length, b.length);
	let start = 0;
	while (start < least && a[start] === b[start]) start++;
	let end = 0;
	while (end < least - start && a[a.length - 1 - end] === b[b.length - 1 - end])
		end++;
	return Math.max(a.length, b.length) - start - end;
}

const share = (at: number, all: number) => (all ? Math.min(1, at / all) : 0);

/** How far down in a block the first thing is that will be another, from 0 to 1. */
export function startOf(before: Block, after: Block): number {
	const first = (a: readonly string[], b: readonly string[]) => {
		const at = a.findIndex((each, i) => each !== b[i]);
		// Only something new at the end.
		return share(at < 0 ? a.length : at, a.length);
	};
	const rows = [before, after].map((block) =>
		tableRows(block)?.map((row) => row.map(textOf).join("\t")),
	);
	if (rows[0] && rows[1]) return first(rows[0], rows[1]);
	const [a, b] = [wordsIn(before), wordsIn(after)];
	return before.type === "code"
		? first(a.split("\n"), b.split("\n"))
		: first([...a], [...b]);
}

/** The same change, and it says the same. */
const isSame = (a: Block | undefined, b: Block | undefined) =>
	a && b ? sameBlock(a, b) : a === b;

export class Follower {
	/** All there are, from the top. */
	private places: readonly FollowPlace[] = [];
	/**
	 * What one was at, by its block: with one more above it, a change can have
	 * another id. Two may propose something for the same one.
	 */
	private readonly visited = new Map<string, Array<Block | undefined>>();
	/** Those left to go to, from the top. */
	private waiting = new Map<string, FollowPlace>();
	/** The user goes on by themselves. */
	private over = false;
	/** For now the page has to stay where it is. */
	private held = false;
	private going: (() => void) | null = null;
	private resting: (() => void) | null = null;
	private looking: (() => void) | null = null;
	/** The one that is looked at. */
	private at: string | null = null;
	/** One stays that long where one is. */
	private until = 0;
	private told = 0;

	constructor(private readonly page: FollowPage) {}

	/** Places not seen yet that one is not taken to; 0 as well while one is. */
	get left(): number {
		return this.over || this.held ? this.count() : 0;
	}

	/** It is going to be shown when one gets there, and not before. */
	holds(key: string): boolean {
		return !this.over && !this.held && this.waiting.has(key);
	}

	/** From now on, for what comes after `known`: also when it was ended before. */
	begin(known: readonly FollowPlace[] = []) {
		for (const { change } of known) this.remember(change);
		this.over = this.page.writes();
		this.sort();
		this.settle();
	}

	/** While it is `held` the page stays, as long as nobody asks to go on. */
	hold(held: boolean) {
		if (this.held === held) return;
		this.held = held;
		if (held) this.halt();
		this.settle();
	}

	/** All there are now, from the top; in place of those until now. */
	update(places: readonly FollowPlace[]) {
		// All were dealt with: what comes then is something new.
		if (!this.places.length && places.length) this.over = this.page.writes();
		this.places = places;
		this.sort();
		this.settle();
	}

	/** The user does something else. */
	end() {
		if (this.over) return;
		this.over = true;
		this.halt();
		this.page.ended();
		this.settle();
	}

	/** The user wants to be taken along again. */
	resume() {
		this.over = false;
		this.held = false;
		this.tell();
		this.look();
	}

	/** What one can see is another part now, or it was scrolled by hand. */
	moved() {
		this.look();
	}

	/** The page was away, and is there again. */
	back() {
		if (!this.over && !this.held && !this.going)
			this.stay(Math.max(BACK_MS, this.until - this.page.now()));
	}

	/** One has seen all of them. */
	saw() {
		this.visit([...this.waiting.keys()]);
	}

	stop() {
		this.halt();
		this.looking?.();
		this.looking = null;
		this.places = [];
		this.waiting.clear();
	}

	private halt() {
		this.going?.();
		this.going = null;
		this.resting?.();
		this.resting = null;
		this.until = 0;
	}

	private count() {
		return new Set([...this.waiting.values()].map(({ place }) => place)).size;
	}

	private tell() {
		const { left } = this;
		if (left === this.told) return;
		this.told = left;
		this.page.changed();
	}

	/** What is in sight is not told of as something left to see. */
	private settle() {
		if (this.waiting.size) this.soon();
		else this.tell();
	}

	private sort() {
		this.waiting = new Map(
			this.places
				.filter(
					({ change }) =>
						!this.visited
							.get(blockIdOf(change))
							?.some((after) => isSame(after, change.after)),
				)
				.map((place) => [place.key, place]),
		);
	}

	private remember(change: ReviewChange) {
		const id = blockIdOf(change);
		this.visited.set(id, [...(this.visited.get(id) ?? []), change.after]);
	}

	private visit(keys: readonly string[]) {
		for (const key of keys) {
			const place = this.waiting.get(key);
			if (place) this.remember(place.change);
			this.waiting.delete(key);
		}
		this.tell();
	}

	/** What just came is drawn a little later. */
	private soon() {
		// One that waits already must not begin anew with each that comes.
		if (this.looking || !this.waiting.size) return;
		this.looking = this.page.still(() => {
			this.looking = null;
			this.look();
		});
	}

	/** Shows what is in sight; else goes on, when one was here long enough. */
	private look() {
		if (this.going || !this.waiting.size || !this.page.ready()) return;
		const sight = this.page.sight();
		const keys = [...this.waiting.keys()];
		if (this.over || this.held) return this.visit(keys.filter(sight.sees));
		const here = keys.find(sight.reads);
		if (here !== undefined) this.show(here);
		else if (!this.resting) this.go(keys.find(sight.ahead) ?? keys[0]);
	}

	private go(key: string) {
		this.going = this.page.go(key, paceFor(this.count()), () => {
			this.going = null;
			if (!this.page.ready()) return;
			// It may be gone by now. Else this is as near as one gets.
			if (this.waiting.has(key)) this.show(key);
			else this.look();
		});
	}

	/** One is at it, and at all others one can read there. */
	private show(key: string) {
		this.at = key;
		this.page.turnTo(key);
		// What is said about it may cover some of them.
		const sight = this.page.sight();
		const here = [...this.waiting.values()].filter(
			(place) => place.key === key || sight.reads(place.key),
		);
		const keys = here.map((place) => place.key);
		this.visit(keys);
		let letters = 0;
		for (const { change } of here) letters += lettersIn(change);
		const { wait, turn, stay } = timingFor(here.length, letters, this.count());
		this.page.arrive(keys, wait, turn);
		if (!this.over) this.stay(Math.max(stay, this.until - this.page.now()));
	}

	/** What is longer than the screen is gone through, before one goes on to the next. */
	private further(): boolean {
		const { at } = this;
		if (at === null || this.over || this.held || this.going) return false;
		if (!this.places.some(({ key }) => key === at) || !this.page.ready())
			return false;
		if (!this.page.rest(at)) return false;
		const left = this.count();
		this.going = this.page.go(at, paceFor(left), () => {
			this.going = null;
			this.stay(timingFor(1, 0, left).stay);
		});
		return true;
	}

	private stay(ms: number) {
		this.resting?.();
		this.until = this.page.now() + ms;
		this.resting = this.page.after(() => {
			this.resting = null;
			if (!this.further()) this.look();
		}, ms);
	}
}
