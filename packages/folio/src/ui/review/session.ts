import { listOrdinals } from "../../model/schema";
import type { Block } from "../../model/types";
import {
	applyChanges,
	blockIdOf,
	fitChange,
	kindOf,
	makeChanges,
	placedBy,
	placeOf,
	type ReviewChange,
	type ReviewFit,
	type ReviewKind,
	sameBlock,
} from "../../review/changes";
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
	/** The first of its group: it has the buttons. */
	first: boolean;
	last: boolean;
	/** The block goes elsewhere: both ends say so. */
	move?: ReviewMove;
}

export interface ReviewMove {
	/** The same at both ends, while there is more than one. */
	number: number | null;
	/** The block that leaves, and the one it is put next to. */
	from: string;
	to: string;
	/** The new place is further down. */
	down: boolean;
}

export interface ReviewGroup {
	key: string;
	set: ReviewSet;
	items: ReviewItem[];
	/** Something in it no longer fits; only by itself. */
	conflict: boolean;
	/** The block it is at. */
	at: string;
	position: number;
}

/** What is drawn at a block. */
export interface ReviewRows {
	/** In place of the block. */
	own?: ReviewItem;
	/** The groups that would change the same block otherwise; the next one first. */
	others: readonly string[];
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
}

export interface ReviewView {
	open: boolean;
	look: ReviewLook;
	/** While that is what is read. */
	outcome: ReviewOutcome | null;
	bar: boolean;
	temporary: boolean;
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
	/** Blocks that just changed. */
	landed: ReadonlySet<string>;
	/** Bumps when the current one should come into view. */
	go: number;
}

/** How it begins, to be known by. */
const begins = (block: Block | undefined) => {
	const text = (block?.content ?? [])
		.map((run) => run.text ?? "")
		.join("")
		.trim();
	return text.length > 24 ? `${text.slice(0, 24)}…` : text;
};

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

/** Shows sets of changes over a document and carries out what is decided. */
export class ReviewSession {
	view: ReviewView;
	private readonly placed: Map<ReviewSet, ReadonlyMap<string, number>>;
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
	/** When each came: of several about a block, the last is the one to see. */
	private readonly came: Map<string, number>;
	/** Of what moves, by its key. They stay as they are when others are decided. */
	private readonly numbers: Map<string, number>;
	/** Where they will be. */
	private places = new Map<string, Array<[id: string, how: string]>>();
	/** Someone went to this one: its place counts as seen. */
	private wanted: string | null = null;
	private stopWaiting: () => void = () => {};
	private stopWatching: () => void = () => {};
	private readonly timers = new Set<ReturnType<typeof setTimeout>>();
	private landed: ReadonlySet<string> = new Set();
	private landing: ReturnType<typeof setTimeout> | undefined;
	private go = 0;
	private arrived = 0;

	/** The document as it would be without what the user wrote; null: that is not marked. */
	private base: Block[] | null = null;
	/** What differs from it. */
	private own: ReviewSet;
	/** What `base` was for each state of the document, to go back to with undo. */
	private readonly bases: WeakMap<readonly Block[], Block[]>;
	/** What the user says about a block. */
	private readonly notes: Map<string, string>;
	/** Those of `own` that were decided on, until the block changes again. */
	private readonly settled: Set<string>;
	private last: Block[];
	/** The document changes by a decision, not by writing. */
	private deciding: "own" | "proposed" | null = null;

	constructor(
		private readonly store: EditorStore,
		private readonly sets: readonly ReviewSet[],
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
		this.placed = new Map(sets.map((set) => [set, placedBy(set.changes)]));
		this.own = { id: OWN, by: own ? own.by : undefined, changes: [] };
		this.last = store.state.blocks;
		this.bases = previous?.bases ?? new WeakMap();
		this.notes = previous?.notes ?? new Map();
		this.settled = previous?.settled ?? new Set();
		if (own) {
			this.base = previous?.base ?? this.last;
			this.bases.set(this.last, this.base);
			this.findOwn();
		}
		this.settle(null);
		this.seen = previous?.seen ?? new Set();
		this.marked = previous?.marked ?? new Set();
		this.numbers = previous?.numbers ?? new Map();
		this.came = previous?.came ?? new Map();
		if (previous) this.current = previous.current;
		this.view = this.compute();
		if (this.view.index < 0) {
			this.current = this.view.groups[0]?.key ?? null;
			this.view = this.compute();
		}
		this.announce();
		this.off = store.subscribeChanges(({ origin }) => {
			this.follow(origin);
			this.settle(origin);
			this.update();
		});
	}

	/** `replaced`: another one goes on with it. Else what the user wrote stays. */
	dispose(replaced = false) {
		this.off();
		this.calm();
		const { changes } = this.own;
		if (!replaced && changes.length) this.tell(this.own, changes, true);
		clearTimeout(this.landing);
	}

	/** Say first where something is about to appear: what is suddenly there is easily missed. */
	private announce() {
		this.calm();
		if (this.look !== "diff" || !moves()) return;
		for (const { key, set } of this.view.groups)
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

	/** Not while the page is still sliding in, or on its way to a place. */
	private pointSoon() {
		this.stopWaiting();
		if (this.coming.size) this.stopWaiting = this.whenStill(() => this.point());
	}

	/** Show the places one can see; the others wait until one gets there. */
	private point() {
		const sees = this.open ? this.inSight() : () => true;
		const now = [...this.coming].filter(
			(key) =>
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
		const timer = setTimeout(() => {
			this.timers.delete(timer);
			this.appear(now);
		}, COMING_MS);
		this.timers.add(timer);
	}

	/** They are there. */
	private appear(keys: readonly string[]) {
		const left = keys.filter((key) => this.coming.has(key));
		if (!left.length) return;
		const done = () => {
			this.drop(left);
			const turn = Math.max(0, ...this.came.values()) + 1;
			for (const key of left) this.came.set(key, turn);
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
		const written =
			undoing || origin === "edit" || origin === "source"
				? this.view.reviewing
				: false;
		if (known) this.base = known;
		else if (this.deciding === "own") {
			// The document went back to it.
		} else if (this.deciding || !written)
			this.base = this.own.changes.length ? this.rebased(was, now) : now;
		this.bases.set(now, this.base);
		this.findOwn();
		if (this.deciding) return;
		const again: ReviewChange[] = [];
		for (const change of this.own.changes)
			if (this.settled.delete(change.id) && undoing) again.push(change);
		if (again.length) this.tell(this.own, again, null);
	}

	/** `base` with what changed otherwise. In what is marked it becomes part of the mark. */
	private rebased(was: Block[], now: Block[]): Block[] {
		const base = this.base ?? now;
		const byId = new Map(base.map((block) => [block.id, block]));
		return applyChanges(base, makeChanges(was, now), (change) =>
			fits(fitChange(change, byId.get(blockIdOf(change)))),
		);
	}

	private findOwn() {
		const { base } = this;
		const now = this.store.state.blocks;
		if (!base) return;
		const groups = new Map<string, ReviewChange[]>();
		if (base !== now)
			for (const change of makeChanges(base, now)) {
				const all = groups.get(change.group);
				if (all) all.push(change);
				else groups.set(change.group, [change]);
			}
		const changes: ReviewChange[] = [];
		for (const all of groups.values()) {
			if (all.every(isBlank)) continue;
			// By the blocks, so that it is the same one after more was written.
			const group = blockIdOf(all[0]);
			const why = all
				.map((change) => this.notes.get(blockIdOf(change)))
				.find((note) => note);
			for (const change of all)
				changes.push({ ...change, id: blockIdOf(change), group, why });
		}
		this.placed.delete(this.own);
		this.own = { ...this.own, changes };
		this.placed.set(this.own, placedBy(changes));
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
		const known = new Map(now.map((block) => [block.id, block]));
		if (accepted) {
			this.base = all
				? now
				: applyChanges(base, changes, ({ id }) => ids.has(id));
			this.bases.set(now, this.base);
			this.findOwn();
			this.land(chosen.flatMap(({ after }) => (after ? [after.id] : [])));
		} else {
			const left = applyChanges(base, changes, ({ id }) => !ids.has(id));
			this.commit(
				left.map((block) => {
					const same = known.get(block.id);
					return same && sameBlock(same, block) ? same : block;
				}),
				"own",
			);
		}
		for (const { id } of chosen) this.settled.add(id);
		this.tell(this.own, chosen, accepted);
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

	private target(set: ReviewSet, change: ReviewChange) {
		return placeOf(
			change,
			this.placed.get(set) as ReadonlyMap<string, number>,
			this.lookup(),
		);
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
		for (const [set, change] of this.all(this.sets)) {
			const key = this.keyOf(set, change);
			const accepted = this.decided.get(key);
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
			if (undone.length) this.tell(set, undone, null);
		}
	}

	private tell(
		set: ReviewSet,
		made: readonly ReviewChange[],
		accepted: ReviewDecision["accepted"],
	) {
		const changes = made.map(({ id }) => id);
		this.options.onDecide?.({
			set: set.id,
			by: set.by,
			changes,
			made: [...made],
			accepted,
		});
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
		for (const [set, change] of this.all()) {
			const key = this.keyOf(set, change);
			if (this.decided.has(key)) continue;
			const fit = this.fit(set, change);
			if (fit.state === "done") continue;
			const id = blockIdOf(change);
			const groupKey = `${set.id}\u0000${change.group}`;
			const kind = kindOf(change);
			let group = groups.get(groupKey);
			const item: ReviewItem = {
				key,
				group: groupKey,
				set,
				change,
				kind,
				fit,
				first: !group,
				last: true,
			};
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
					};
					item.move = move;
					moved.push({ item, move, position });
				}
				ghosts.push({ item, at, start: target === null });
			}
			if (!group) {
				group = {
					key: groupKey,
					set,
					items: [],
					conflict: false,
					at,
					position,
				};
				groups.set(groupKey, group);
			}
			const previous = group.items[group.items.length - 1];
			if (previous) previous.last = false;
			group.items.push(item);
			group.conflict ||= !fits(fit);
		}

		const sorted = [...groups.values()].sort((a, b) => a.position - b.position);
		const current = this.current;
		const index = sorted.findIndex((group) => group.key === current);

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
		const point = (group: string, id: string, how: string, mark = how) => {
			if (!this.coming.has(group)) return;
			const places = this.places.get(group);
			if (places) places.push([id, how]);
			else this.places.set(group, [[id, how]]);
			if (!this.pulsing.has(group)) {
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
			point(item.group, id, item.move ? "moved" : item.kind);
			if (number && this.open && this.pulsing.has(item.group))
				coming.set(id, `${coming.get(id)} n${number}`);
		}
		for (const { item, at: id, start } of ghosts) {
			const side = start ? "before" : "after";
			point(item.group, id, side, item.move ? `${side} move` : side);
			if (!this.pulsing.has(item.group)) continue;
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
			!this.open || !this.coming.has(item.group);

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
		for (const { item, id } of owns.filter(drawn))
			about.set(id, [...(about.get(id) ?? []), item]);
		for (const [id, items] of about) {
			const row = at(id);
			const front =
				items.find(({ group }) => group === current) ??
				items.reduce((one, next) =>
					(this.came.get(next.group) ?? 0) > (this.came.get(one.group) ?? 0)
						? next
						: one,
				);
			const from = items.indexOf(front);
			row.own = front;
			row.others = [...items.slice(from + 1), ...items.slice(0, from)].map(
				({ group }) => group,
			);
		}
		for (const { item, id } of leaving.filter(drawn)) {
			const row = at(id);
			if (!row.leaves || item.group === current) row.leaves = item;
		}
		for (const { item, at: id, start } of ghosts.filter(drawn))
			at(id)[start ? "before" : "after"].push(item);

		return {
			open: this.open,
			look: this.look,
			outcome: this.open && this.look === "after" ? this.outcome(sorted) : null,
			bar: this.options.bar !== false,
			temporary: Boolean(this.options.temporary),
			reviewing,
			apart: this.base !== null && sorted.length > 0,
			groups: sorted,
			index,
			current: index < 0 ? null : current,
			rows,
			coming,
			gaps,
			later,
			landed: this.landed,
			go: this.go,
		};
	}

	private outcome(groups: readonly ReviewGroup[]): ReviewOutcome {
		const { blocks, taken } = this.carryOut(groups, true);
		const numbers = listOrdinals(blocks, true);
		return {
			blocks: new Map(blocks.map((block) => [block.id, block])),
			ordinals: new Map(blocks.map((block, i) => [block.id, numbers[i]])),
			taken: new Set(taken.map(({ key }) => key)),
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
		this.drop(this.coming);
		this.calm();
		if (this.look === look && this.open) return;
		this.look = look;
		this.open = true;
		this.update();
	}

	/** Go to the first one, unless that takes someone away from what they write. */
	begin() {
		const { activeId, mode } = this.store.state;
		if (!this.open) return;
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
		this.wanted = this.current;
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

	goTo(key: string, scroll = true) {
		this.current = key;
		this.look = "diff";
		if (scroll) this.show();
		else this.update();
	}

	/** From one end of a move to the other. */
	goAlong(item: ReviewItem, to: "from" | "to", scroll: (id: string) => void) {
		if (!item.move) return;
		this.goTo(item.group, false);
		scroll(item.move[to]);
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
		for (const group of groups) {
			if (group.set === this.own) {
				// It is there.
				taken.push(group);
				continue;
			}
			if (all && group.conflict) continue;
			// One accepted before this may have changed the same words.
			if (all && blocks !== now) {
				const byId = new Map(blocks.map((block) => [block.id, block]));
				if (
					!group.items.every(({ change }) => {
						const fit = fitChange(change, byId.get(blockIdOf(change)));
						return fits(fit) || fit.state === "done";
					})
				)
					continue;
			}
			const ids = new Set(group.items.map(({ change }) => change.id));
			blocks = applyChanges(blocks, group.set.changes, ({ id }) => ids.has(id));
			taken.push(group);
		}
		return { blocks, taken };
	}

	/** How many accepting all would take; the others are for a decision of their own. */
	fitting(): number {
		return this.carryOut(this.view.groups, true).taken.length;
	}

	/** Decide on one group, by default the current one, or on all. */
	decide(accepted: boolean, which: string | "all" | null = null) {
		const { groups, index } = this.view;
		const chosen =
			which === "all"
				? groups
				: groups.filter((group) => group.key === (which ?? this.current));
		if (!chosen.length) return;
		this.drop(chosen.map(({ key }) => key));
		const from = which && which !== "all" ? -1 : index;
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
			const made = bySet.get(group.set) ?? [];
			bySet.set(group.set, made);
			for (const { change, key, fit } of group.items) {
				made.push(
					fit.state === "conflict"
						? { ...change, before: fit.current }
						: { ...change, before: fit.before, after: fit.after },
				);
				this.decided.set(key, accepted);
				if (accepted && change.after) touched.push(change.after.id);
			}
		}
		if (accepted && blocks !== this.store.state.blocks) {
			this.land(touched);
			this.commit(blocks, "proposed");
		}
		if (own.size) this.decideOwn(accepted, own);
		this.update();
		const { groups: left } = this.view;
		if (left.length && from >= 0) {
			this.current = left[Math.min(from, left.length - 1)].key;
			if (this.open) this.show();
			else this.update();
		}
		for (const [set, made] of bySet)
			if (made.length) this.tell(set, made, accepted);
	}

	/** What a decision does to the document, in one step to undo. */
	private commit(blocks: Block[], about: "own" | "proposed") {
		const { store } = this;
		// Nobody is writing: undoing it must not put the caret where it once was.
		if (store.state.activeId === null) store.caret = null;
		this.deciding = about;
		store.commit(blocks, { focus: null });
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
