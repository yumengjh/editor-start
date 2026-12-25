import { listOrdinals } from "../../model/schema";
import type { Block, FocusPosition } from "../../model/types";
import {
	applyChanges,
	blockIdOf,
	fitChange,
	kindOf,
	makeChanges,
	type Placed,
	placeOf,
	type ReviewChange,
	type ReviewFit,
	type ReviewKind,
	sameBlock,
} from "../../review/changes";
import { mergeBlock } from "../../review/merge";
import {
	OWN,
	type ReviewDecision,
	type ReviewLook,
	type ReviewOptions,
	type ReviewSet,
} from "../../review/types";
import type { ChangeOrigin, EditorStore } from "../../store/store";

/** How long it shows where a change is about to appear. */
const COMING_MS = 1700;
/** Then they appear one after the other, from the top; the last one this much later at most. */
const TURN_MS = 170;
const TURNS_MS = 1200;

/** Of fewer changes than this one can keep track. */
const MANY = 6;

/** Whether things may move. */
export const moves = () =>
	typeof matchMedia !== "undefined" &&
	!matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How long what was accepted stays marked. */
const LANDED_MS = 700;

export type PendingFit = Exclude<ReviewFit, { state: "done" }>;

/** One change that is left to decide on, as it fits the document now. */
export interface ReviewItem {
	key: string;
	group: string;
	set: ReviewSet;
	change: ReviewChange;
	kind: ReviewKind;
	fit: PendingFit;
	/** Several proposed to change this block, in other words each: all of them, and `fit` has them together. */
	with?: readonly ReviewItem[];
	/** The block it is at. */
	at: string;
	/** The first of its group. */
	lead: boolean;
	/** Its place among those of its group right next to it; undefined: it is by itself. */
	part?: "first" | "middle" | "last";
	/** One group may be in several places: which of them this is, from 0. */
	run: number;
	/** The block goes elsewhere: both ends say so. */
	move?: ReviewMove;
	/** All that is proposed for the block when only one of them can be, this one among them. */
	choices?: readonly ReviewItem[];
	/** So many other places are changed with it, where one has to choose. */
	along?: number;
	/** It was proposed, and is in the document because the user writes in it. */
	taken?: Taken;
	/** Which is what they did. */
	edited?: boolean;
}

/** A proposed change the user began to write in. */
export interface Taken {
	/** More than one when several changed the block. */
	from: ReadonlyArray<{ set: ReviewSet; change: ReviewChange }>;
	group: string;
	/** The block as it was then; none where it goes. */
	after?: Block;
}

/** Of the marks in the document: what it would be without them, and whose they are. */
interface Marks {
	base: Block[];
	/** By the block. Never changed, only replaced. */
	taken: ReadonlyMap<string, Taken>;
}

export interface ReviewMove {
	/** The same at both ends, while there is more than one. */
	number: number | null;
	/** The block that leaves, and the one it is put next to. */
	from: string;
	to: string;
	/** The new place is further down. */
	down: boolean;
	/** How the block begins it is put after; none at the very start. */
	after?: string;
}

export interface ReviewSpot {
	item: ReviewItem;
	/** Where the block leaves, not where it goes. */
	leaves: boolean;
}

export interface ReviewGroup {
	key: string;
	/** Of those that are in it because they change the same block. */
	keys: readonly string[];
	/** The first one's. */
	set: ReviewSet;
	items: ReviewItem[];
	/** The first at each place the group is at. */
	runs: ReviewItem[];
	/** Something in it no longer fits; only by itself. */
	conflict: boolean;
	/** The keys of those it cannot be together with: to accept it is to reject them. */
	rivals: readonly string[];
	/** The block it is at. */
	at: string;
	position: number;
}

/** A press on accept or reject, to be taken back. */
export interface ReviewStep {
	id: number;
	at: number;
	accepted: boolean;
	/** How many it was about, and how the first begins. */
	count: number;
	text: string;
}

interface Step extends ReviewStep {
	/** The changes, with the set as it was. */
	made: Array<{
		set: ReviewSet;
		change: ReviewChange;
		group: string;
		taken?: Taken;
	}>;
	/** What it did to the document, and to `base`: from and to. */
	doc?: [Block[], Block[]];
	base?: [Block[], Block[]];
	/** The document right after it. */
	result: Block[];
}

/** So many are remembered. */
const STEPS = 50;
/** How long it says that some could not be taken back. */
const MISSED_MS = 4000;

/** What is drawn at a block. */
export interface ReviewRows {
	/** In place of the block. */
	own?: ReviewItem;
	/** What else would be done to the same block, and is decided on by itself. */
	others: readonly ReviewItem[];
	/** The block goes elsewhere, whatever else changes in it. */
	leaves?: ReviewItem;
	before: ReviewItem[];
	after: ReviewItem[];
}

/** Room for one that is about to come between blocks. */
export interface ReviewGap {
	key: string;
	/** It is there already, elsewhere: how it begins, and its number. */
	move?: { number: number | null; text: string };
}

/** The document with all that fits accepted, to be read. */
export interface ReviewOutcome {
	blocks: ReadonlyMap<string, Block>;
	ordinals: ReadonlyMap<string, number>;
	/** The groups that are in it; the others no longer fit. */
	taken: ReadonlySet<string>;
	/** Where the user has to choose, once for each place. */
	left: readonly ReviewLeft[];
}

export interface ReviewLeft {
	item: ReviewItem;
	/** The block it is shown at, or right before. */
	at: string;
	before: boolean;
}

export interface ReviewView {
	open: boolean;
	look: ReviewLook;
	/** While that is what is read. */
	outcome: ReviewOutcome | null;
	bar: boolean;
	temporary: boolean;
	/** So much changes that one reads first how it would be. */
	wide: boolean;
	/** Changes are shown and wait: else one just writes. */
	reviewing: boolean;
	/** Some wait, shown or not, and what one writes meanwhile can be marked. */
	apart: boolean;
	groups: readonly ReviewGroup[];
	index: number;
	/** The key of the current group. */
	current: string | null;
	rows: ReadonlyMap<string, ReviewRows>;
	/** Where changes are about to appear: the kind of the one at a block, `before` or `after` it, or its `mark`. */
	coming: ReadonlyMap<string, string>;
	/** What comes in the gaps of `coming`, by the block and the side. */
	gaps: ReadonlyMap<string, readonly ReviewGap[]>;
	/** Where some will be pointed out once one sees the place; a mark in the margin until then. */
	later: ReadonlyMap<string, string>;
	/** What can be taken back, the last one first. */
	steps: readonly ReviewStep[];
	/** So many could not be: they were changed since. */
	missed: number;
	/** Blocks that just changed. */
	landed: ReadonlySet<string>;
	/** Bumps when the current one should come into view. */
	go: number;
	/** Which change of the current group one is at, and at which end of a move. */
	spot: ReviewSpot | null;
	/** The block one writes in after it was drawn as a change: all around it stays. */
	entered: string | null;
}

/** How it begins, to be known by. */
export const begins = (block: Block | undefined) => {
	const text = (block?.content ?? [])
		.map((run) => run.text ?? "")
		.join("")
		.trim();
	return text.length > 24 ? `${text.slice(0, 24)}…` : text;
};

/** One can write in it. */
const isText = (block: Block) =>
	Array.isArray(block.content) ||
	block.type === "code" ||
	block.type === "table";

const wasEdited = ({ after }: Taken, now: Block | undefined) =>
	after && now ? !sameBlock(after, now) : after !== now;

const fits = (fit: ReviewFit) =>
	fit.state === "ready" || fit.state === "adjusted";

/** Nothing one would decide on: a line that is still empty. */
const isBlank = ({ before, after }: ReviewChange) => {
	const block = after ?? before;
	return (
		!(before && after) &&
		block?.type === "paragraph" &&
		!block.content?.some((run) => run.text)
	);
};

/** Whether one can go on writing in it: in what conflicts one chooses first, and what only moves has no new words. */
export const canTake = ({ set, change, fit, kind }: ReviewItem) =>
	set.id !== OWN &&
	kind !== "moved" &&
	fits(fit) &&
	Boolean(change.after && isText(change.after));

/** What was proposed in one item. */
export const partsOf = (item: ReviewItem): readonly ReviewItem[] =>
	item.with ?? [item];

/** One block with what each of these does to it; null when they are about the same words. */
function combine(items: readonly ReviewItem[]): Block | null {
	let block: Block | null = null;
	for (const { fit } of items) {
		if (!fit.before || !fit.after) return null;
		block = block ? mergeBlock(fit.before, block, fit.after) : fit.after;
		if (!block) return null;
	}
	return block;
}

/**
 * Who changes the same block in other words is no alternative to choose from:
 * all of it is shown at once and decided on as one. `merges`: the changes that
 * are drawn in place of their block.
 */
function joinGroups(
	groups: readonly ReviewGroup[],
	merges: ReadonlySet<ReviewItem>,
): ReviewGroup[] {
	const can = ({ set, conflict }: ReviewGroup) => set.id !== OWN && !conflict;
	const times = new Map<string, number>();
	for (const group of groups.filter(can))
		for (const { change } of group.items) {
			const id = blockIdOf(change);
			times.set(id, (times.get(id) ?? 0) + 1);
		}
	type Items = Map<string, readonly ReviewItem[]>;
	interface Several {
		groups: readonly ReviewGroup[];
		items: Items;
	}
	/** All or nothing: in each block they share their words have to be others. */
	const both = (a: Several, b: Several): Several | null => {
		const items: Items = new Map(a.items);
		let shares = false;
		for (const [id, more] of b.items) {
			const there = a.items.get(id);
			if (there) {
				shares = true;
				const all = [...there, ...more];
				if (!all.every((item) => merges.has(item)) || !combine(all))
					return null;
				items.set(id, all);
			} else items.set(id, more);
		}
		return shares ? { groups: [...a.groups, ...b.groups], items } : null;
	};
	const out: Several[] = [];
	for (const group of groups) {
		let one: Several = {
			groups: [group],
			items: new Map(
				group.items.map((item) => [blockIdOf(item.change), [item]]),
			),
		};
		let at = out.length;
		if (
			can(group) &&
			group.items.some(({ change }) => (times.get(blockIdOf(change)) ?? 0) > 1)
		)
			for (let i = out.length - 1; i >= 0; i--) {
				if (!can(out[i].groups[0])) continue;
				const joined = both(out[i], one);
				if (!joined) continue;
				if (at < out.length) out.splice(at, 1);
				one = joined;
				at = i;
			}
		out[at] = one;
	}
	return out.map(({ groups: [first, ...more], items }) => {
		if (!more.length) return first;
		const { key } = first;
		return {
			...first,
			keys: [first, ...more].map((group) => group.key),
			items: [...items.values()].map((all) => {
				for (const item of all) item.group = key;
				const after = all.length > 1 ? combine(all) : null;
				return after ? withAll(all[0], all, after) : all[0];
			}),
		};
	});
}

const withAll = (
	first: ReviewItem,
	all: readonly ReviewItem[],
	after: Block,
): ReviewItem => ({
	...first,
	with: all,
	fit: { state: "adjusted", before: all[0].fit.before as Block, after },
});

/** Accepted one after the other, in either order, nothing of them is lost. */
const together = (a: ReviewItem, b: ReviewItem) => {
	// It cannot be at two places.
	if (a.move && b.move) return false;
	const after = (one: ReviewItem, next: ReviewItem) =>
		partsOf(next).every(({ change }) => {
			const fit = fitChange(change, one.fit.after);
			return fits(fit) || fit.state === "done";
		});
	return after(a, b) && after(b, a);
};

/**
 * What goes and what comes next to it is one decision, for want of knowing
 * better. Once something else is proposed for the block that goes, it is not:
 * to choose that must not turn down what only stands beside it. `split`: those
 * that are by themselves from then on.
 */
function splitLoose(groups: Map<string, ReviewGroup>, split: Set<string>) {
	const loose = [...groups.values()].filter(
		({ items }) =>
			items.length > 1 &&
			items.every(({ change }) => change.loose === change.group),
	);
	if (!loose.length) return;
	/** They keep the place of the group: what came first is first. */
	const parts = new Map<string, ReviewGroup[]>();
	const byBlock = new Map<string, ReviewItem[]>();
	for (const { set, conflict, items } of groups.values())
		if (set.id !== OWN && !conflict)
			for (const item of items) {
				const id = blockIdOf(item.change);
				byBlock.set(id, [...(byBlock.get(id) ?? []), item]);
			}
	for (const group of loose) {
		for (const item of group.items)
			if (
				byBlock
					.get(blockIdOf(item.change))
					?.some((other) => other !== item && !together(item, other))
			)
				split.add(item.key);
		const alone = group.items.filter(({ key }) => split.has(key));
		if (!alone.length) continue;
		const rest = group.items.filter(({ key }) => !split.has(key));
		for (const item of alone) {
			const key = `${group.key}\u0000${item.change.id}`;
			item.group = key;
			const own: ReviewGroup = {
				...group,
				key,
				keys: [key],
				items: [item],
				conflict: !fits(item.fit),
			};
			parts.set(group.key, [...(parts.get(group.key) ?? []), own]);
		}
		if (rest.length) {
			group.items = rest;
			group.conflict = rest.some(({ fit }) => !fits(fit));
			parts.get(group.key)?.push(group);
		}
	}
	if (!parts.size) return;
	const all = [...groups.values()].flatMap(
		(group) => parts.get(group.key) ?? [group],
	);
	groups.clear();
	for (const group of all) groups.set(group.key, group);
}

/** Which of them contradict each other: one ticks a block, the other removes it. */
function findRivals(groups: readonly ReviewGroup[]) {
	const byBlock = new Map<string, Array<[ReviewGroup, ReviewItem]>>();
	for (const group of groups)
		if (group.set.id !== OWN && !group.conflict)
			for (const item of group.items) {
				const id = blockIdOf(item.change);
				const there = byBlock.get(id);
				if (there) there.push([group, item]);
				else byBlock.set(id, [[group, item]]);
			}
	for (const all of byBlock.values()) {
		if (all.length < 2) continue;
		for (const [group, item] of all) {
			const against = all.filter(
				([other, its]) => other !== group && !together(item, its),
			);
			if (!against.length) continue;
			group.rivals = [
				...new Set([...group.rivals, ...against.map(([{ key }]) => key)]),
			];
			// In the order they came, whichever one is looked at.
			item.along = group.items.length - 1;
			item.choices = all
				.filter((one) => one[0] === group || against.includes(one))
				.map(([, its]) => its);
		}
	}
}

/** From the top, and which of them are right next to each other. */
function arrange(
	group: ReviewGroup,
	positions: ReadonlyMap<ReviewItem, number>,
) {
	const { items } = group;
	const at = (item: ReviewItem) => positions.get(item) ?? 0;
	items.sort((a, b) => at(a) - at(b));
	/** With no other block between. */
	const joins = (a: ReviewItem | undefined, b: ReviewItem | undefined) => {
		if (!a || !b) return false;
		const blocks = Number(at(a) % 2 === 0) + Number(at(b) % 2 === 0);
		return at(b) - at(a) <= blocks;
	};
	items.forEach((item, i) => {
		const up = joins(items[i - 1], item);
		const down = joins(item, items[i + 1]);
		if (!up) group.runs.push(item);
		item.lead = i === 0;
		item.run = group.runs.length - 1;
		item.part = up ? (down ? "middle" : "last") : down ? "first" : undefined;
	});
	group.at = items[0].at;
	group.position = at(items[0]);
}

/** One of each place where nothing was taken: what one chooses from is one place. */
function leftOf(
	groups: readonly ReviewGroup[],
	taken: readonly ReviewGroup[],
): ReviewItem[] {
	const has = new Set(taken);
	const said = new Set<string>();
	return groups.flatMap((group) => {
		if (has.has(group)) return [];
		const { items } = group;
		const item =
			items.find(({ choices }) => choices) ??
			items.find(({ fit }) => !fits(fit)) ??
			items[0];
		const id = blockIdOf(item.change);
		if (item.choices && said.has(id)) return [];
		if (item.choices) said.add(id);
		return [item];
	});
}

/** A change among all the others. */
interface InLine {
	key: string;
	set: string;
	/** The block it is about. */
	block: string;
	added: boolean;
	/** It puts the block somewhere: a new one, or one that moves. */
	puts: boolean;
}

/** Shows sets of changes over a document and carries out what is decided. */
export class ReviewSession {
	view: ReviewView;
	/** All that was ever shown, in order; what the host left out since, too. */
	private line: readonly InLine[];
	/** The same by the block they are about: of a set, and of the first one there is. */
	private ranks: ReadonlyMap<string, InLine & { rank: number }> = new Map();
	/** Blocks that went to another place by a decision, and are no longer among the changes. */
	private readonly went: Set<string>;
	/** Changes that are no longer one with those next to them. */
	private readonly split: Set<string>;
	private readonly decided = new Map<string, boolean>();
	private readonly off: () => void;
	private current: string | null = null;
	private open: boolean;
	private look: ReviewLook;
	/** Those that were pointed out in the text; the marks in the margin do not count. */
	private readonly seen: Set<string>;
	private readonly marked: Set<string>;
	/** Not drawn yet; `pulsing`: it shows where. */
	private coming = new Set<string>();
	private pulsing = new Set<string>();
	/** Where someone dragged cards to, from their own place. */
	readonly dragged: Map<string, { x: number; y: number }>;
	/** The row or column that is gone whose mark in a table was pressed. */
	pointed: { block: string; line: string } | null = null;
	/** When each came: of several about a block, the last is the one to see. */
	private readonly came: Map<string, number>;
	private batch: number;
	/** Of what moves, by its key. They stay as they are when others are decided. */
	private readonly numbers: Map<string, number>;
	/** Where they will be. */
	private places = new Map<string, Array<[id: string, how: string]>>();
	/** Someone went to this one, an item: its place counts as seen. */
	private wanted: string | null = null;
	private stopWaiting: () => void = () => {};
	private stopWatching: () => void = () => {};
	private readonly timers = new Set<ReturnType<typeof setTimeout>>();
	private landed: ReadonlySet<string> = new Set();
	private landing: ReturnType<typeof setTimeout> | undefined;
	private wide = false;
	private steps: Step[];
	private missed = 0;
	private missing: ReturnType<typeof setTimeout> | undefined;
	private go = 0;
	private arrived = 0;
	private entered: string | null = null;
	/** In the current group: the key of the change. */
	private spot: { key: string; leaves: boolean } | null = null;

	/** The document as it would be without what the user wrote; null: that is not marked. */
	private base: Block[] | null = null;
	/** What differs from it. */
	private own: ReviewSet;
	/** Those of `own` that someone else proposed. */
	private taken: ReadonlyMap<string, Taken>;
	/** What they were for each state of the document, to go back to with undo. */
	private readonly bases: WeakMap<readonly Block[], Marks>;
	/** What the user writes is marked, not only what they write in a proposed change. */
	private readonly marking: boolean;
	private readonly offState: () => void;
	private gone = false;
	/** What the user says about a block. */
	private readonly notes: Map<string, string>;
	/** Those of `own` that were decided on, until the block changes again. */
	private readonly settled: Set<string>;
	private last: Block[];
	/** The document changes by a decision, not by writing. */
	private deciding: "own" | "proposed" | null = null;

	constructor(
		private readonly store: EditorStore,
		private sets: readonly ReviewSet[],
		private readonly options: ReviewOptions,
		private readonly notify: () => void,
		/** Run a change of what is drawn so that all moves to its new place. */
		private readonly glide: (change: () => void) => void,
		/** Once the page has come to rest; returns how to call it off. */
		private readonly whenStill: (run: () => void) => () => void,
		/** Tells of a block, or of the gap `before` or `after` it, whether one can see it now. */
		private readonly inSight: () => (id: string, how: string) => boolean,
		/** Each time it was scrolled, and came to rest; returns how to stop that. */
		private readonly whenScrolled: (run: () => void) => () => void,
		/** Mark what the user writes, under this name. */
		own: false | { by?: string },
		/** What was shown until now: the reader stays where they are in it. */
		previous?: ReviewSession,
	) {
		this.open = options.open ?? previous?.open ?? true;
		this.look = previous?.look ?? "diff";
		this.split = previous?.split ?? new Set();
		this.went = previous?.went ?? new Set();
		if (previous)
			for (const [set, change] of previous.all(previous.sets))
				if (change.moved && previous.decided.get(previous.keyOf(set, change)))
					this.went.add(blockIdOf(change));
		this.line = previous?.line ?? [];
		this.lineUp();
		this.own = { id: OWN, by: own ? own.by : undefined, changes: [] };
		this.last = store.state.blocks;
		this.bases = previous?.bases ?? new WeakMap();
		this.notes = previous?.notes ?? new Map();
		this.settled = previous?.settled ?? new Set();
		this.marking = Boolean(own);
		this.taken = previous?.taken ?? new Map();
		this.base = previous?.base ?? (own ? this.last : null);
		this.holdTaken();
		this.remember();
		this.findOwn();
		this.settle(null);
		this.seen = previous?.seen ?? new Set();
		this.marked = previous?.marked ?? new Set();
		this.numbers = previous?.numbers ?? new Map();
		this.came = previous?.came ?? new Map();
		this.dragged = previous?.dragged ?? new Map();
		this.batch = previous?.batch ?? 0;
		this.steps = previous?.steps ?? [];
		if (previous) this.current = previous.current;
		this.view = this.compute();
		if (this.view.index < 0) {
			this.current = this.view.groups[0]?.key ?? null;
			this.view = this.compute();
		}
		if (options.look === "auto" && this.open && !previous?.view.groups.length)
			this.readFirst();
		this.announce();
		this.off = store.subscribeChanges(({ origin }) => {
			this.follow(origin);
			this.settle(origin);
			this.update();
			this.letGoSoon();
		});
		this.offState = store.subscribe((changed) => {
			if (!changed.has("activeId")) return;
			if (this.entered !== store.state.activeId) this.entered = null;
			this.letGoSoon();
		});
	}

	/** `replaced`: another one goes on with it. Else what the user wrote stays. */
	dispose(replaced = false) {
		this.gone = true;
		if (!replaced) this.letGo(null);
		this.off();
		this.offState();
		this.calm();
		const { changes } = this.own;
		if (!replaced && changes.length) this.tellOwn(changes, true);
		clearTimeout(this.landing);
		clearTimeout(this.missing);
	}

	/** Red and green all over cannot be read: begin with how it would be. */
	private readFirst() {
		const { blocks } = this.store.state;
		let touched = 0;
		let added = 0;
		for (const { items } of this.view.groups) {
			touched += items.length;
			added += items.filter(({ kind }) => kind === "added").length;
		}
		if (touched < MANY || touched * 2 <= blocks.length + added) return;
		this.wide = true;
		this.look = "after";
		this.view = this.compute();
	}

	/** Say first where something is about to appear: what is suddenly there is easily missed. */
	private announce() {
		this.calm();
		if (this.look !== "diff" || !moves()) return;
		for (const { key, set } of this.items())
			if (
				set !== this.own &&
				!this.seen.has(key) &&
				(this.open || !this.marked.has(key))
			)
				this.coming.add(key);
		if (!this.coming.size) return;
		this.view = this.compute();
		if (this.open) this.stopWatching = this.whenScrolled(() => this.point());
		this.pointSoon();
	}

	/** All that wait, from the top. */
	private items() {
		return this.view.groups
			.flatMap(({ items }) => items.flatMap(partsOf))
			.sort((a, b) => this.store.indexOf(a.at) - this.store.indexOf(b.at));
	}

	/** Not while the page is still sliding in, or on its way to a place. */
	private pointSoon() {
		this.stopWaiting();
		if (this.coming.size) this.stopWaiting = this.whenStill(() => this.point());
	}

	/** Show the places one can see; the others wait until one gets there. */
	private point() {
		const sees = this.open ? this.inSight() : () => true;
		const now = this.items()
			.map(({ key }) => key)
			.filter(
				(key) =>
					this.coming.has(key) &&
					!this.pulsing.has(key) &&
					(key === this.wanted ||
						this.places.get(key)?.some(([id, how]) => sees(id, how))),
			);
		this.wanted = null;
		if (!now.length) return;
		const show = () => {
			for (const key of now) this.pulsing.add(key);
			this.update();
		};
		if (this.open) this.glide(show);
		else show();
		// All at once nobody can follow.
		const turn = Math.min(TURN_MS, TURNS_MS / now.length);
		now.forEach((key, i) => {
			const timer = setTimeout(
				() => {
					this.timers.delete(timer);
					this.appear(key, i === 0);
				},
				COMING_MS + i * turn,
			);
			this.timers.add(timer);
		});
	}

	/** It is there. */
	private appear(key: string, first: boolean) {
		if (!this.coming.has(key)) return;
		if (first) this.batch++;
		const done = () => {
			this.drop([key]);
			this.came.set(key, this.batch);
			this.update();
		};
		if (this.open) this.glide(done);
		else done();
		if (!this.coming.size) this.calm();
	}

	/** These have been pointed out. */
	private drop(keys: Iterable<string>) {
		for (const key of [...keys]) {
			(this.open ? this.seen : this.marked).add(key);
			this.coming.delete(key);
			this.pulsing.delete(key);
		}
	}

	/** Nothing is about to appear any more. */
	private calm() {
		this.stopWaiting();
		this.stopWatching();
		for (const timer of this.timers) clearTimeout(timer);
		this.timers.clear();
		this.coming.clear();
		this.pulsing.clear();
		this.wanted = null;
	}

	/* ------------------------------ the user's own ------------------------ */

	/** Keep `base` in step with a change of the document. */
	private follow(origin: ChangeOrigin) {
		const was = this.last;
		const now = this.store.state.blocks;
		this.last = now;
		if (!this.base || now === was) return;
		const undoing = origin === "undo" || origin === "redo";
		const known = undoing ? this.bases.get(now) : undefined;
		const written = undoing || origin === "edit" || origin === "source";
		if (known) {
			this.base = known.base;
			this.taken = known.taken;
			this.holdTaken();
		} else if (this.deciding === "own") {
			// The document went back to it.
		} else if (this.deciding || !written)
			this.base = this.marks() ? this.rebased(was, now) : now;
		else if (!this.marking || !this.view.reviewing)
			this.base = this.marks() ? this.rebased(was, now, true) : now;
		this.findOwn();
		if (undoing && !known && this.taken.size) {
			// Back before it was written in.
			const left = new Set(this.own.changes.map(({ id }) => id));
			this.taken = new Map([...this.taken].filter(([id]) => left.has(id)));
		}
		this.remember();
		if (this.deciding) return;
		const again: ReviewChange[] = [];
		for (const change of this.own.changes)
			if (this.settled.delete(change.id) && undoing) again.push(change);
		if (again.length) {
			this.forget(this.own, again);
			this.tellOwn(again, null);
		}
	}

	/** Something in the document is marked. */
	private marks() {
		return this.own.changes.length > 0 || this.taken.size > 0;
	}

	private remember() {
		if (this.base)
			this.bases.set(this.store.state.blocks, {
				base: this.base,
				taken: this.taken,
			});
	}

	/**
	 * `base` with what changed otherwise. In what is marked it becomes part of
	 * the mark: where both changed the same words, or, when the user `wrote`
	 * it, always.
	 */
	private rebased(was: Block[], now: Block[], wrote = false): Block[] {
		const base = this.base ?? now;
		const byId = new Map(base.map((block) => [block.id, block]));
		const marked = new Set(
			wrote
				? [...this.own.changes.map(({ id }) => id), ...this.taken.keys()]
				: [],
		);
		return applyChanges(
			base,
			makeChanges(was, now),
			(change) =>
				!marked.has(blockIdOf(change)) &&
				fits(fitChange(change, byId.get(blockIdOf(change)))),
		);
	}

	private findOwn() {
		const { base, taken } = this;
		const now = this.store.state.blocks;
		if (!base) return;
		const groups = new Map<string, ReviewChange[]>();
		if (base !== now)
			for (const change of makeChanges(base, now)) {
				// What was proposed together stays so.
				const key = taken.get(blockIdOf(change))?.group ?? change.group;
				const all = groups.get(key);
				if (all) all.push(change);
				else groups.set(key, [change]);
			}
		const changes: ReviewChange[] = [];
		for (const all of groups.values()) {
			const from = taken.get(blockIdOf(all[0]));
			if (!from && all.every(isBlank)) continue;
			// By the blocks, so that it is the same one after more was written.
			const group = from?.group ?? blockIdOf(all[0]);
			const why = all
				.map((change) => this.notes.get(blockIdOf(change)))
				.find((note) => note);
			for (const change of all)
				changes.push({ ...change, id: blockIdOf(change), group, why });
		}
		this.own = { ...this.own, changes };
	}

	/** What the user says about a change of theirs. Nothing is drawn anew. */
	setNote(key: string, note: string) {
		const group = this.view.groups.find((each) => each.key === key);
		for (const { change } of group?.items ?? []) {
			change.why = note || undefined;
			this.notes.set(blockIdOf(change), note);
		}
	}

	/** Decide on some of `own`: the document has them already. */
	private decideOwn(accepted: boolean, ids: ReadonlySet<string>) {
		const { base, store } = this;
		if (!base) return;
		const { changes } = this.own;
		const chosen = changes.filter(({ id }) => ids.has(id));
		if (!chosen.length) return;
		const now = store.state.blocks;
		const all = chosen.length === changes.length;
		const { taken } = this;
		this.release(
			chosen.map(({ id }) => id),
			accepted,
		);
		if (accepted) {
			this.base = all
				? now
				: applyChanges(base, changes, ({ id }) => ids.has(id));
			this.remember();
			this.findOwn();
			this.land(chosen.flatMap(({ after }) => (after ? [after.id] : [])));
		} else {
			this.commit(this.without(ids), "own");
		}
		for (const { id } of chosen) this.settled.add(id);
		this.tellOwn(chosen, accepted, taken);
	}

	/** The document without these of `own`. */
	private without(ids: ReadonlySet<string>): Block[] {
		const { base, own, store } = this;
		const now = store.state.blocks;
		if (!base) return now;
		const known = new Map(now.map((block) => [block.id, block]));
		return applyChanges(base, own.changes, ({ id }) => !ids.has(id)).map(
			(block) => {
				const same = known.get(block.id);
				return same && sameBlock(same, block) ? same : block;
			},
		);
	}

	/* ------------------------ writing in what is proposed ----------------- */

	/**
	 * The user goes on writing in a proposed change: it comes into the document
	 * as if they had written it, still marked, and is decided on as before.
	 * Until something is written it can leave without a trace.
	 */
	take(
		key: string,
		blockId: string,
		/** Null: it is changed without the caret in it. */
		position: FocusPosition | null = "end",
	) {
		const { store } = this;
		const group = this.view.groups.find((each) => each.key === key);
		if (!group || group.conflict || group.set === this.own) return;
		this.drop(group.items.flatMap(partsOf).map((item) => item.key));
		if (!this.base) {
			this.base = store.state.blocks;
			this.remember();
		}
		const { blocks } = this.carryOut([group], false);
		const byId = new Map(blocks.map((block) => [block.id, block]));
		const ids = new Set(group.items.map(({ change }) => blockIdOf(change)));
		// What the user had written there is not turned down along with it.
		if (this.own.changes.some(({ id }) => ids.has(id)))
			this.base = applyChanges(this.base, this.own.changes, ({ id }) =>
				ids.has(id),
			);
		const taken = new Map(this.taken);
		for (const item of group.items) {
			const id = blockIdOf(item.change);
			const from = partsOf(item);
			taken.set(id, {
				from: from.map(({ set, change }) => ({ set, change })),
				group: key,
				after: byId.get(id),
			});
			for (const each of from) this.decided.set(each.key, true);
		}
		this.taken = taken;
		this.current = `${OWN}\u0000${key}`;
		this.spot = { key: `${OWN}\u0000${blockId}`, leaves: false };
		if (position !== null) this.entered = blockId;
		this.commit(blocks, "own", false);
		if (position === null) return;
		store.setActive(blockId);
		store.focus(blockId, position);
	}

	/** The caret goes into a change that is in the document: it is the current one. */
	enter(key: string, blockId: string) {
		this.entered = blockId;
		this.current = key;
		this.spot = { key: `${OWN}\u0000${blockId}`, leaves: false };
		this.update();
	}

	/** Not in the middle of what changes the caret, or the document. */
	private letGoSoon() {
		if (!this.taken.size) return;
		queueMicrotask(() => {
			if (!this.gone) this.letGo(this.store.state.activeId);
		});
	}

	/** What nothing was written in is only proposed again, once the caret is elsewhere. */
	private letGo(activeId: string | null) {
		const groups = new Map<string, Array<[string, Taken]>>();
		for (const entry of this.taken) {
			const all = groups.get(entry[1].group);
			if (all) all.push(entry);
			else groups.set(entry[1].group, [entry]);
		}
		const marked = new Set(this.own.changes.map(({ id }) => id));
		for (const [group, all] of groups) {
			const ids = all.map(([id]) => id);
			if (activeId !== null && ids.includes(activeId)) continue;
			if (!ids.some((id) => marked.has(id))) {
				// Written back to what was there: that is a no.
				this.release(ids, false);
				this.remember();
				for (const id of ids) this.settled.add(id);
				for (const [, { from }] of all)
					for (const { set, change } of from) this.tell(set, [change], false);
				this.update();
				continue;
			}
			if (all.some(([id, from]) => wasEdited(from, this.store.get(id))))
				continue;
			const left = this.without(new Set(ids));
			this.release(ids, null);
			if (this.current === `${OWN}\u0000${group}`) this.current = group;
			this.commit(left, "own", false);
		}
	}

	/** These are no longer of `own`: decided on, or (null) as if never taken. */
	private release(ids: readonly string[], accepted: boolean | null) {
		const taken = new Map(this.taken);
		for (const id of ids) {
			const from = taken.get(id);
			if (!from) continue;
			for (const { set, change } of from.from) {
				const key = this.keyOf(set, change);
				if (accepted === null) this.decided.delete(key);
				else this.decided.set(key, accepted);
			}
			taken.delete(id);
		}
		this.taken = taken;
	}

	private proposedIn() {
		return [...this.taken.values()].flatMap(({ from }) => from);
	}

	/** They are in the document: not to be shown as proposed as well. */
	private holdTaken() {
		for (const { set, change } of this.proposedIn())
			this.decided.set(this.keyOf(set, change), true);
	}

	/* ------------------------------- reading ------------------------------ */

	private keyOf(set: ReviewSet, change: ReviewChange) {
		return `${set.id}\u0000${change.id}`;
	}

	private lookup() {
		const { store } = this;
		const { blocks } = store.state;
		return {
			has: (id: string) => store.indexOf(id) >= 0,
			next: (id: string | null) =>
				blocks[id === null ? 0 : store.indexOf(id) + 1]?.id,
		};
	}

	/** What the host left out stays behind the one it came after. */
	private lineUp() {
		const now = [...this.all(this.sets)].map(([set, change]) => ({
			key: this.keyOf(set, change),
			set: set.id,
			block: blockIdOf(change),
			added: !change.before,
			puts: !change.before || Boolean(change.moved),
		}));
		const there = new Set(now.map(({ key }) => key));
		const left = new Map<string, InLine[]>();
		let last = "";
		for (const each of this.line) {
			if (there.has(each.key)) last = each.key;
			else left.set(last, [...(left.get(last) ?? []), each]);
		}
		this.line = [
			...(left.get("") ?? []),
			...now.flatMap((each) => [each, ...(left.get(each.key) ?? [])]),
		];
		const ranks = new Map<string, InLine & { rank: number }>();
		this.line.forEach((each, rank) => {
			ranks.set(`${each.set}\u0000${each.block}`, { ...each, rank });
			if (each.puts && !ranks.has(each.block))
				ranks.set(each.block, { ...each, rank });
		});
		this.ranks = ranks;
	}

	/**
	 * Which of the blocks around it come before a change. What was accepted
	 * stays where it was shown: before those that came after it, whoever
	 * proposed them. `moved`: went to another place just now.
	 */
	private placedFor(
		set: ReviewSet,
		change: ReviewChange,
		moved?: ReadonlySet<string>,
	): Placed {
		const own = blockIdOf(change);
		return {
			get: (id) => {
				const mine = this.ranks.get(`${set.id}\u0000${id}`);
				if (mine && (mine.puts || id === own)) return mine.rank;
				const other = this.ranks.get(id);
				// One that is only to be moved is not there because of that.
				return other &&
					(other.added ||
						this.decided.get(other.key) ||
						this.went.has(id) ||
						moved?.has(id))
					? other.rank
					: undefined;
			},
		};
	}

	private target(set: ReviewSet, change: ReviewChange) {
		return placeOf(change, this.placedFor(set, change), this.lookup());
	}

	private fit(set: ReviewSet, change: ReviewChange): ReviewFit {
		const { store } = this;
		if (set === this.own)
			return { state: "ready", before: change.before, after: change.after };
		const index = store.indexOf(blockIdOf(change));
		if (index < 0) return fitChange(change, undefined);
		const { blocks } = store.state;
		let inPlace = false;
		if (change.moved) {
			const target = this.target(set, change);
			inPlace =
				target === undefined
					? index === blocks.length - 1
					: target === (blocks[index - 1]?.id ?? null);
		}
		return fitChange(change, blocks[index], inPlace);
	}

	/** `sets`, or those with what the user wrote. */
	private *all(
		sets: readonly ReviewSet[] = [...this.sets, this.own],
	): Generator<[ReviewSet, ReviewChange]> {
		for (const set of sets)
			for (const change of set.changes) yield [set, change];
	}

	/**
	 * What the document has by itself is accepted: another device was faster, or
	 * it was done again. What was undone is asked again.
	 */
	private settle(origin: ChangeOrigin | null) {
		const changed = new Map<
			ReviewSet,
			{ done: ReviewChange[]; undone: ReviewChange[] }
		>();
		const held = new Set(
			this.proposedIn().map(({ set, change }) => this.keyOf(set, change)),
		);
		for (const [set, change] of this.all(this.sets)) {
			const key = this.keyOf(set, change);
			const accepted = this.decided.get(key);
			if (held.has(key)) continue;
			if (accepted === false || (accepted && origin !== "undo")) continue;
			const fit = this.fit(set, change);
			const of = changed.get(set) ?? { done: [], undone: [] };
			if (!accepted && fit.state === "done") {
				this.decided.set(key, true);
				of.done.push(change);
			} else if (accepted && fits(fit)) {
				this.decided.delete(key);
				if (!of.undone.length) this.current = `${set.id}\u0000${change.group}`;
				of.undone.push(change);
			} else continue;
			changed.set(set, of);
		}
		for (const [set, { done, undone }] of changed) {
			if (done.length) this.tell(set, done, true);
			if (undone.length) {
				this.forget(set, undone);
				this.tell(set, undone, null);
			}
		}
	}

	private tell(
		set: ReviewSet,
		made: readonly ReviewChange[],
		accepted: ReviewDecision["accepted"],
		edited: string[] = [],
	) {
		const changes = made.map(({ id }) => id);
		this.options.onDecide?.({
			set: set.id,
			by: set.by,
			changes,
			made: [...made],
			accepted,
			edited: edited.length ? edited : undefined,
		});
	}

	/** Of `own`; what someone else proposed is told as theirs. */
	private tellOwn(
		changes: readonly ReviewChange[],
		accepted: ReviewDecision["accepted"],
		taken = this.taken,
	) {
		const mine: ReviewChange[] = [];
		const theirs = new Map<
			ReviewSet,
			{ made: ReviewChange[]; edited: string[] }
		>();
		for (const change of changes) {
			const from = taken.get(change.id);
			if (!from) {
				mine.push(change);
				continue;
			}
			for (const { set, change: proposed } of from.from) {
				const of = theirs.get(set) ?? { made: [], edited: [] };
				theirs.set(set, of);
				const { id, group, why, place } = proposed;
				of.made.push({ ...change, id, group, why, place });
				if (wasEdited(from, change.after)) of.edited.push(id);
			}
		}
		if (mine.length) this.tell(this.own, mine, accepted);
		for (const [set, { made, edited }] of theirs)
			this.tell(set, made, accepted, edited);
	}

	private compute(): ReviewView {
		const { store } = this;
		const { blocks } = store.state;
		const last = blocks[blocks.length - 1].id;
		const groups = new Map<string, ReviewGroup>();
		const ghosts: Array<{ item: ReviewItem; at: string; start: boolean }> = [];
		const owns: Array<{ item: ReviewItem; id: string }> = [];
		const moved: Array<{
			item: ReviewItem;
			move: ReviewMove;
			position: number;
		}> = [];
		const leaving: Array<{ item: ReviewItem; id: string }> = [];
		/** Blocks are at even ones, what goes after them at the next. */
		const positions = new Map<ReviewItem, number>();
		for (const [set, change] of this.all()) {
			const key = this.keyOf(set, change);
			if (this.decided.has(key)) continue;
			const fit = this.fit(set, change);
			if (fit.state === "done") continue;
			const id = blockIdOf(change);
			const groupKey = `${set.id}\u0000${change.group}`;
			// It comes back, whatever was changed in it.
			const kind = fit.state === "gone" ? "added" : kindOf(change);
			let group = groups.get(groupKey);
			const item: ReviewItem = {
				key,
				group: groupKey,
				set,
				change,
				kind,
				fit,
				at: id,
				lead: false,
				run: 0,
			};
			if (set === this.own) {
				item.taken = this.taken.get(change.id);
				item.edited = item.taken && wasEdited(item.taken, change.after);
			}
			let at = id;
			let position = store.indexOf(id) * 2;
			const inPlace =
				!change.moved || fit.state === "conflict" || set === this.own;
			if (position >= 0 && inPlace) {
				if (fit.state === "conflict") {
					position++;
					ghosts.push({ item, at, start: false });
				} else owns.push({ item, id });
			} else {
				if (position >= 0) leaving.push({ item, id });
				const target = this.target(set, change);
				at = target === undefined ? last : (target ?? blocks[0].id);
				const leaves = position;
				position = target === null ? -1 : store.indexOf(at) * 2 + 1;
				if (leaves >= 0) {
					const move = {
						number: null,
						from: id,
						to: at,
						down: position > leaves,
						after: target === null ? undefined : begins(store.get(at)),
					};
					item.move = move;
					moved.push({ item, move, position });
				}
				ghosts.push({ item, at, start: target === null });
			}
			if (!group) {
				group = {
					key: groupKey,
					keys: [groupKey],
					set,
					items: [],
					runs: [],
					conflict: false,
					rivals: [],
					at,
					position,
				};
				groups.set(groupKey, group);
			}
			item.at = at;
			positions.set(item, position);
			group.items.push(item);
			group.conflict ||= !fits(fit);
		}

		const front = groups.get(this.current ?? "")?.items[0];
		splitLoose(groups, this.split);
		// It goes on with the block it was at.
		if (front && front.group !== this.current) this.current = front.group;
		const sorted = joinGroups(
			[...groups.values()],
			new Set(
				owns.flatMap(({ item }) => (item.kind === "modified" ? [item] : [])),
			),
		);
		/** What is drawn for a change that is there together with others. */
		const joint = new Map<ReviewItem, ReviewItem>();
		for (const group of sorted) {
			for (const item of group.items)
				for (const part of item.with ?? []) {
					joint.set(part, item);
					positions.set(item, positions.get(part) ?? 0);
				}
			arrange(group, positions);
		}
		sorted.sort((a, b) => a.position - b.position);
		findRivals(sorted);
		const index = sorted.findIndex(({ keys }) =>
			keys.includes(this.current ?? ""),
		);
		if (index >= 0) this.current = sorted[index].key;
		const { current } = this;

		moved.sort((a, b) => a.position - b.position);
		for (const { item } of moved)
			if (!this.numbers.has(item.key))
				this.numbers.set(item.key, this.numbers.size + 1);
		if (this.numbers.size > 1)
			for (const { item, move } of moved)
				move.number = this.numbers.get(item.key) ?? null;

		const gaps = new Map<string, ReviewGap[]>();
		const coming = new Map<string, string>();
		const later = new Map<string, string>();
		this.places.clear();
		const point = (key: string, id: string, how: string, mark = how) => {
			if (!this.coming.has(key)) return;
			const places = this.places.get(key);
			if (places) places.push([id, how]);
			else this.places.set(key, [[id, how]]);
			if (!this.pulsing.has(key)) {
				if (this.open && !later.has(id)) later.set(id, mark);
				return;
			}
			const known = coming.get(id);
			if (!this.open) coming.set(id, "mark");
			else if (!known) coming.set(id, how);
			else if (!known.split(" ").includes(how))
				coming.set(id, `${known} ${how}`);
		};
		for (const { item, id } of [...owns, ...leaving]) {
			const number = item.move?.number;
			point(item.key, id, item.move ? "moved" : item.kind);
			if (number && this.open && this.pulsing.has(item.key))
				coming.set(id, `${coming.get(id)} n${number}`);
		}
		for (const { item, at: id, start } of ghosts) {
			const side = start ? "before" : "after";
			point(item.key, id, side, item.move ? `${side} move` : side);
			if (!this.pulsing.has(item.key)) continue;
			const gap = `${id} ${side}`;
			const there = gaps.get(gap) ?? [];
			there.push({
				key: item.key,
				move: item.move && {
					number: item.move.number,
					text: begins(item.change.after ?? item.change.before),
				},
			});
			gaps.set(gap, there);
		}
		/** Out of sight, the marks in the margin are all there is. */
		const drawn = ({ item }: { item: ReviewItem }) =>
			!this.open || !this.coming.has(item.key);

		const reviewing = this.open && sorted.length > 0;
		const rows = new Map<string, ReviewRows>();
		const at = (id: string) => {
			let row = rows.get(id);
			if (!row) {
				row = { others: [], before: [], after: [] };
				rows.set(id, row);
			}
			return row;
		};
		// Several about the same block take turns: the current one, the one that
		// just came, or the first.
		const about = new Map<string, ReviewItem[]>();
		const parts = new Map<ReviewItem, ReviewItem[]>();
		for (const { item, id } of owns.filter(drawn)) {
			const all = joint.get(item);
			const known = all && parts.get(all);
			if (known) {
				known.push(item);
				continue;
			}
			if (all) parts.set(all, [item]);
			about.set(id, [...(about.get(id) ?? []), all ?? item]);
		}
		/** Without those that are still to be pointed out. */
		const visible = (item: ReviewItem) => {
			const some = parts.get(item);
			const after = some && some.length < partsOf(item).length && combine(some);
			return after ? withAll(item, some, after) : item;
		};
		for (const [id, items] of about) {
			const row = at(id);
			const front =
				items.find(({ group }) => group === current) ??
				items.reduce((one, next) =>
					(this.came.get(next.key) ?? 0) > (this.came.get(one.key) ?? 0)
						? next
						: one,
				);
			const from = items.indexOf(front);
			row.own = visible(front);
			row.others = [...items.slice(from + 1), ...items.slice(0, from)];
		}
		for (const { item, id } of leaving.filter(drawn)) {
			const row = at(id);
			if (!row.leaves || item.group === current) row.leaves = item;
		}
		for (const { item, at: id, start } of ghosts.filter(drawn)) {
			const side = at(id)[start ? "before" : "after"];
			// It is about the block, and in one frame with it: nothing in between.
			const to =
				item.fit.state === "conflict"
					? side.findIndex(({ fit }) => fit.state !== "conflict")
					: -1;
			side.splice(to < 0 ? side.length : to, 0, item);
		}
		if (this.open) this.join(coming, rows, gaps);

		return {
			open: this.open,
			look: this.look,
			outcome:
				this.open && this.look === "after" ? this.outcome(sorted, rows) : null,
			bar: this.options.bar !== false,
			temporary: Boolean(this.options.temporary),
			wide: this.wide && this.look === "after",
			reviewing,
			apart: this.marking && sorted.length > 0,
			groups: sorted,
			index,
			current: index < 0 ? null : current,
			rows,
			coming,
			gaps,
			later,
			steps: this.steps,
			missed: this.missed,
			landed: this.landed,
			go: this.go,
			entered: this.entered,
			spot: this.spotOf(sorted[index]),
		};
	}

	private spotOf(group: ReviewGroup | undefined): ReviewSpot | null {
		if (!group) return null;
		const { spot } = this;
		const item = group.items.find(({ key }) => key === spot?.key);
		return item && spot
			? { item, leaves: spot.leaves && Boolean(item.move) }
			: { item: group.items[0], leaves: false };
	}

	/** What happens to several blocks in a row is said once, in one frame. */
	private join(
		coming: Map<string, string>,
		rows: ReadonlyMap<string, ReviewRows>,
		gaps: ReadonlyMap<string, readonly ReviewGap[]>,
	) {
		const { store } = this;
		const { blocks, activeId } = store.state;
		const alone = (id: string) => {
			const how = coming.get(id);
			return (how === "modified" || how === "removed") &&
				!rows.has(id) &&
				id !== activeId
				? how
				: null;
		};
		for (const id of [...coming.keys()]) {
			const how = alone(id);
			if (!how) continue;
			const start = store.indexOf(id);
			const goesOn = (i: number) =>
				blocks[i] &&
				blocks[i + 1] &&
				alone(blocks[i].id) === how &&
				alone(blocks[i + 1].id) === how &&
				!gaps.has(`${blocks[i].id} after`) &&
				!gaps.has(`${blocks[i + 1].id} before`);
			if (goesOn(start - 1)) continue;
			let end = start;
			while (goesOn(end)) end++;
			if (end === start) continue;
			const count = end - start + 1;
			// Only after the last: until then each is looked at as it was.
			for (let i = start; i <= end; i++) {
				const joins = [
					i > start ? "up" : "",
					i < end ? "down" : "",
					i === start ? `x${count}` : "",
				].filter(Boolean);
				coming.set(blocks[i].id, `${how} ${joins.join(" ")}`);
			}
		}
	}

	private outcome(
		groups: readonly ReviewGroup[],
		rows: ReadonlyMap<string, ReviewRows>,
	): ReviewOutcome {
		const { blocks, taken } = this.carryOut(groups, true);
		const numbers = listOrdinals(blocks, true);
		return {
			blocks: new Map(blocks.map((block) => [block.id, block])),
			ordinals: new Map(blocks.map((block, i) => [block.id, numbers[i]])),
			taken: new Set(taken.map(({ key }) => key)),
			left: leftOf(groups, taken).map((item) => {
				// What one chooses for a block is said there, also when it would go elsewhere.
				const at = item.choices ? blockIdOf(item.change) : item.at;
				return {
					item,
					at,
					before: rows.get(at)?.before.includes(item) ?? false,
				};
			}),
		};
	}

	private update() {
		this.view = this.compute();
		if (this.view.index < 0 && this.view.groups.length) {
			this.current = this.view.groups[0].key;
			this.view = this.compute();
		}
		this.notify();
	}

	/* ------------------------------- deciding ----------------------------- */

	setOpen(open: boolean) {
		if (this.open === open) return;
		// What was only marked is about to appear in the text.
		this.calm();
		this.open = open;
		this.look = "diff";
		if (open) {
			this.announce();
			const near = this.nearest();
			if (near) {
				this.current = near;
				this.update();
			} else this.show();
		} else this.update();
	}

	/** The one to go on with, when there is no need to go elsewhere: one is on the screen, or someone writes. */
	private nearest(): string | null {
		const { groups, current } = this.view;
		if (this.store.state.activeId !== null) return current;
		const sees = this.inSight();
		const seen = groups.filter(({ at }) => sees(at, "modified"));
		return (seen.find(({ key }) => key === current) ?? seen[0])?.key ?? null;
	}

	setLook(look: ReviewLook) {
		// Now one has seen all of it.
		this.drop(this.items().map(({ key }) => key));
		this.wide = false;
		this.calm();
		if (this.look === look && this.open) return;
		this.look = look;
		this.open = true;
		this.update();
	}

	/** Go to the first one, unless that takes someone away from what they write. */
	begin() {
		const { activeId, mode } = this.store.state;
		// It is read from the top.
		if (!this.open || this.wide) return;
		if (
			this.options.temporary ||
			(activeId === null && (mode === "wysiwyg" || mode === "split"))
		)
			this.show();
	}

	/** Bring the current one into view; what is not mounted is scrolled to first. */
	private show() {
		const { store } = this;
		this.go++;
		this.wanted =
			this.view.groups.find(({ key }) => key === this.current)?.items[0]?.key ??
			null;
		if (store.state.mode !== "wysiwyg" && store.state.mode !== "split")
			store.setMode("wysiwyg");
		this.update();
		const group = this.view.groups[this.view.index];
		if (!group) return;
		// It is being written: its row comes later, when the caret goes elsewhere,
		// and must not take the caret from there.
		if (store.state.activeId === group.at) this.arrived = this.go;
		store.reveal(group.at);
		store.scrollToBlock(group.at, "auto");
		this.pointSoon();
	}

	/** Whether the current row has to come into view: once, not each time it is drawn. */
	arrive(): boolean {
		if (this.arrived === this.go) return false;
		this.arrived = this.go;
		return true;
	}

	/** `spot`: the change of the group that was pressed. */
	goTo(
		key: string,
		scroll = true,
		spot: { key: string; leaves: boolean } | null = null,
	) {
		this.current = key;
		this.spot = spot;
		this.look = "diff";
		if (scroll) this.show();
		else this.update();
	}

	/** From one end of a move to the other. */
	goAlong(item: ReviewItem, to: "from" | "to", scroll: (id: string) => void) {
		if (!item.move) return;
		this.goTo(item.group, false, { key: item.key, leaves: to === "from" });
		scroll(item.move[to]);
	}

	/** To the next place the same group is at. */
	goOn(item: ReviewItem, scroll: (next: ReviewItem) => void) {
		const group = this.view.groups.find(({ key }) => key === item.group);
		const next = group?.runs[(item.run + 1) % group.runs.length];
		if (!next) return;
		this.goTo(item.group, false, { key: next.key, leaves: false });
		scroll(next);
	}

	pointAt(block: string, line: string) {
		this.pointed = { block, line };
		this.update();
	}

	/** Nobody writes any more: the current one is as before, with the focus. */
	rest() {
		if (!this.gone && this.open && this.look === "diff") this.show();
	}

	step(by: number) {
		const { groups, index } = this.view;
		if (!groups.length) return;
		const next = (index + by + groups.length) % groups.length;
		const opening = !this.open;
		this.open = true;
		this.look = "diff";
		if (opening) this.announce();
		this.goTo(groups[next].key);
	}

	/** The document with these accepted, as far as they fit when it is about all. */
	private carryOut(groups: readonly ReviewGroup[], all: boolean) {
		const now = this.store.state.blocks;
		let blocks: Block[] = now;
		const taken: ReviewGroup[] = [];
		const moved = new Set<string>();
		for (const group of groups) {
			if (group.set === this.own) {
				// It is there.
				taken.push(group);
				continue;
			}
			// Nobody chooses for the user.
			if (all && (group.conflict || group.rivals.length)) continue;
			const bySet = new Map<ReviewSet, ReviewChange[]>();
			for (const { set, change } of group.items.flatMap(partsOf))
				bySet.set(set, [...(bySet.get(set) ?? []), change]);
			let next: Block[] | null = blocks;
			for (const [set, changes] of bySet) {
				// One accepted before this may have changed the same words.
				if (all && next !== now) {
					const byId: ReadonlyMap<string, Block> = new Map(
						next.map((block) => [block.id, block]),
					);
					const fit = changes.every((change) => {
						const fit = fitChange(change, byId.get(blockIdOf(change)));
						return fits(fit) || fit.state === "done";
					});
					if (!fit) {
						next = null;
						break;
					}
				}
				const ids = new Set(changes.map(({ id }) => id));
				next = applyChanges(
					next,
					set.changes,
					({ id }) => ids.has(id),
					(change) => this.placedFor(set, change, moved),
				);
			}
			if (!next) continue;
			for (const changes of bySet.values())
				for (const change of changes)
					if (change.moved) moved.add(blockIdOf(change));
			blocks = next;
			taken.push(group);
		}
		return { blocks, taken };
	}

	/** How many accepting all would take, and at how many places one has to choose. */
	fitting(): { count: number; left: number } {
		const { groups } = this.view;
		const { taken } = this.carryOut(groups, true);
		return { count: taken.length, left: leftOf(groups, taken).length };
	}

	/** Decide on one group, by default the current one, or on all. */
	decide(accepted: boolean, which: string | "all" | null = null) {
		const { groups, index } = this.view;
		const chosen =
			which === "all"
				? groups
				: groups.filter((group) => group.key === (which ?? this.current));
		if (!chosen.length) return;
		this.drop(
			chosen.flatMap(({ items }) => items.flatMap(partsOf).map((i) => i.key)),
		);
		let from = which && which !== "all" ? -1 : index;
		const was = { doc: this.store.state.blocks, base: this.base };
		const about: Step["made"] = [];
		const { taken: held } = this;
		const first = chosen[0].items[0].change;
		const own = new Set<string>();
		const proposed = chosen.filter((group) => {
			if (group.set !== this.own) return true;
			for (const { change } of group.items) own.add(change.id);
			return false;
		});
		const { blocks, taken } = accepted
			? this.carryOut(proposed, which === "all")
			: { blocks: this.store.state.blocks, taken: proposed };
		const bySet = new Map<ReviewSet, ReviewChange[]>();
		const touched: string[] = [];
		for (const group of taken) {
			for (const { set, change, key, fit } of group.items.flatMap(partsOf)) {
				const made = bySet.get(set) ?? [];
				bySet.set(set, made);
				made.push(
					fit.state === "conflict"
						? { ...change, before: fit.current }
						: { ...change, before: fit.before, after: fit.after },
				);
				this.decided.set(key, accepted);
				about.push({ set, change, group: group.key });
				if (accepted && change.after) touched.push(change.after.id);
			}
		}
		// To choose one is to turn down what cannot be together with it.
		const turned = new Map<ReviewSet, ReviewChange[]>();
		if (accepted && which !== "all")
			for (const group of taken)
				for (const rival of groups) {
					if (!group.rivals.includes(rival.key)) continue;
					// The next one is not passed over.
					if (groups.indexOf(rival) < index) from--;
					for (const { set, change, key } of rival.items.flatMap(partsOf)) {
						turned.set(set, [...(turned.get(set) ?? []), change]);
						this.decided.set(key, false);
						this.drop([key]);
						// It is one decision, and is taken back as one.
						about.push({ set, change, group: group.key });
					}
				}
		if (accepted && blocks !== this.store.state.blocks) {
			this.land(touched);
			this.commit(blocks, "proposed");
		}
		const between = { doc: this.store.state.blocks, base: this.base };
		if (own.size) {
			for (const { set, key, items } of chosen)
				if (set.id === OWN)
					for (const { change } of items)
						about.push({
							set: this.own,
							change,
							group: key,
							taken: held.get(change.id),
						});
			this.decideOwn(accepted, own);
		}
		const now = this.store.state.blocks;
		const step: Step = {
			id: (this.steps[0]?.id ?? 0) + 1,
			at: Date.now(),
			accepted,
			count: new Set(about.map(({ group }) => group)).size,
			text: begins(first.after ?? first.before),
			made: about,
			doc: now === was.doc ? undefined : [was.doc, now],
			base:
				accepted && own.size && between.base && this.base
					? [between.base, this.base]
					: undefined,
			result: now,
		};
		if (about.length) this.steps = [step, ...this.steps].slice(0, STEPS);
		this.update();
		const { groups: left } = this.view;
		if (which === "all" && left.length && this.look === "after") {
			// All that could be read there is done; these are seen by themselves.
			this.look = "diff";
			this.current = left[0].key;
			this.show();
		} else if (left.length && from >= 0) {
			this.current = left[Math.min(from, left.length - 1)].key;
			if (this.open) this.show();
			else this.update();
		}
		for (const [set, made] of bySet)
			if (made.length) this.tell(set, made, accepted);
		for (const [set, made] of turned) this.tell(set, made, false);
	}

	/** These are no longer decided: there is nothing to take back. */
	private forget(set: ReviewSet, changes: readonly ReviewChange[]) {
		const gone = new Set(changes.map(({ id }) => id));
		this.steps = this.steps
			.map((step) => {
				const made = step.made.filter(
					(each) => each.set.id !== set.id || !gone.has(each.change.id),
				);
				return made.length === step.made.length
					? step
					: { ...step, made, count: new Set(made.map((m) => m.group)).size };
			})
			.filter(({ made }) => made.length);
	}

	/** Whether the last decision left no trace in the document that undo would go back to. */
	onlyHere(): boolean {
		const [step] = this.steps;
		return Boolean(
			step && !step.doc && step.result === this.store.state.blocks,
		);
	}

	/**
	 * Decide on these again: the last few, or one by its id. Only what they did
	 * is taken back; what was written since stays, and where it was written in
	 * the same words the decision stays too.
	 */
	takeBack(which: number | { id: number }) {
		const steps =
			typeof which === "number"
				? this.steps.slice(0, which)
				: this.steps.filter(({ id }) => id === which.id);
		if (!steps.length) return;
		let missed = 0;
		let back: string | null = null;
		for (const step of steps) {
			const kept = this.reverse(step);
			missed += kept.size;
			back = step.made.find(({ group }) => !kept.has(group))?.group ?? back;
		}
		this.steps = this.steps.filter((step) => !steps.includes(step));
		this.missed = missed;
		clearTimeout(this.missing);
		if (missed)
			this.missing = setTimeout(() => {
				this.missed = 0;
				this.update();
			}, MISSED_MS);
		if (back) this.current = back;
		this.wide = false;
		this.look = "diff";
		this.update();
		if (back && this.open) this.show();
	}

	/** Returns the groups that have to stay as they were decided. */
	private reverse({ made, doc, base, accepted }: Step): Set<string> {
		const now = this.store.state.blocks;
		const byBlock = new Map(
			made.map(({ change, group }) => [blockIdOf(change), group]),
		);
		const kept = new Set<string>();
		const back = doc
			? makeChanges(doc[1], doc[0]).filter((change) =>
					byBlock.has(blockIdOf(change)),
				)
			: [];
		if (back.length) {
			const known = new Map(now.map((block) => [block.id, block]));
			for (const change of back) {
				const fit = fitChange(change, known.get(blockIdOf(change)));
				if (!fits(fit) && fit.state !== "done")
					kept.add(byBlock.get(blockIdOf(change)) as string);
			}
		}
		const goes = ({ group }: { group: string }) => !kept.has(group);
		const chosen = made.filter(goes);
		const goesBack = (change: ReviewChange) =>
			goes({ group: byBlock.get(blockIdOf(change)) ?? "" });
		const again = chosen.flatMap(({ change, taken }) =>
			taken ? ([[change.id, taken]] as const) : [],
		);
		if (again.length) this.taken = new Map([...this.taken, ...again]);
		this.holdTaken();
		// First, or it would count as done, or as undone.
		for (const { set, change } of chosen) {
			this.decided.delete(this.keyOf(set, change));
			if (set.id === OWN) this.settled.delete(change.id);
			else this.putBack(set, change);
		}
		if (back.some(goesBack)) {
			const blocks = applyChanges(now, back, goesBack);
			this.commit(
				blocks,
				!accepted && made.some(({ set }) => set.id === OWN)
					? "own"
					: "proposed",
			);
		}
		if (base && this.base) {
			const mine = new Set(
				chosen.flatMap(({ set, change }) =>
					set.id === OWN ? [blockIdOf(change)] : [],
				),
			);
			this.base = applyChanges(
				this.base,
				makeChanges(base[1], base[0]),
				(change) => mine.has(blockIdOf(change)),
			);
			this.remember();
			this.findOwn();
		}
		const bySet = new Map<ReviewSet, ReviewChange[]>();
		for (const { set, change } of chosen)
			bySet.set(set, [...(bySet.get(set) ?? []), change]);
		for (const [set, changes] of bySet)
			if (set.id === OWN) this.tellOwn(changes, null);
			else this.tell(set, changes, null);
		return kept;
	}

	/** The host may have left it out since: it is shown again, where it was. */
	private putBack(from: ReviewSet, change: ReviewChange) {
		const set = this.sets.find(({ id }) => id === from.id);
		if (set?.changes.some(({ id }) => id === change.id)) return;
		const has = new Set([change.id, ...(set?.changes ?? []).map((c) => c.id)]);
		const known = from.changes.filter(({ id }) => has.has(id));
		const more = (set?.changes ?? []).filter(
			({ id }) => !known.some((each) => each.id === id),
		);
		const next = { ...from, changes: [...known, ...more] };
		this.sets = set
			? this.sets.map((each) => (each === set ? next : each))
			: [...this.sets, next];
		this.lineUp();
	}

	/** What a decision does to the document, in one step to undo. */
	private commit(blocks: Block[], about: "own" | "proposed", history = true) {
		const { store } = this;
		// Nobody is writing: undoing it must not put the caret where it once was.
		if (store.state.activeId === null) store.caret = null;
		this.deciding = about;
		store.commit(blocks, history ? { focus: null } : { focus: null, history });
		this.deciding = null;
	}

	/** Mark these for a moment. */
	private land(ids: readonly string[]) {
		this.landed = new Set([...this.landed, ...ids]);
		clearTimeout(this.landing);
		this.landing = setTimeout(() => {
			this.landed = new Set();
			this.update();
		}, LANDED_MS);
	}
}
