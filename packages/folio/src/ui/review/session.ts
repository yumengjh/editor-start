import { listOrdinals } from "../../model/schema";
import type { Block } from "../../model/types";
import {
	applyChanges,
	blockIdOf,
	fitChange,
	kindOf,
	placedBy,
	placeOf,
	type ReviewChange,
	type ReviewFit,
	type ReviewKind,
} from "../../review/changes";
import type {
	ReviewDecision,
	ReviewLook,
	ReviewOptions,
	ReviewSet,
} from "../../review/types";
import type { ChangeOrigin, EditorStore } from "../../store/store";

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
	/** The block goes elsewhere. */
	leaves?: ReviewItem;
	before: ReviewItem[];
	after: ReviewItem[];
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
	groups: readonly ReviewGroup[];
	index: number;
	/** The key of the current group. */
	current: string | null;
	rows: ReadonlyMap<string, ReviewRows>;
	/** Blocks that just changed. */
	landed: ReadonlySet<string>;
	/** Bumps when the current one should come into view. */
	go: number;
}

const fits = (fit: ReviewFit) =>
	fit.state === "ready" || fit.state === "adjusted";

/** Shows sets of changes over a document and carries out what is decided. */
export class ReviewSession {
	view: ReviewView;
	private readonly placed: Map<ReviewSet, ReadonlyMap<string, number>>;
	private readonly decided = new Map<string, boolean>();
	private readonly off: () => void;
	private current: string | null = null;
	private open: boolean;
	private look: ReviewLook;
	private landed: ReadonlySet<string> = new Set();
	private landing: ReturnType<typeof setTimeout> | undefined;
	private go = 0;
	private arrived = 0;

	constructor(
		private readonly store: EditorStore,
		private readonly sets: readonly ReviewSet[],
		private readonly options: ReviewOptions,
		private readonly notify: () => void,
		/** What was shown until now: the reader stays where they are in it. */
		previous?: ReviewSession,
	) {
		this.open = options.open ?? previous?.open ?? true;
		this.look = previous?.look ?? "diff";
		this.placed = new Map(sets.map((set) => [set, placedBy(set.changes)]));
		this.settle(null);
		if (previous) this.current = previous.current;
		this.view = this.compute();
		if (this.view.index < 0) {
			this.current = this.view.groups[0]?.key ?? null;
			this.view = this.compute();
		}
		this.off = store.subscribeChanges(({ origin }) => {
			this.settle(origin);
			this.update();
		});
	}

	dispose() {
		this.off();
		clearTimeout(this.landing);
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

	private *all(): Generator<[ReviewSet, ReviewChange]> {
		for (const set of this.sets)
			for (const change of set.changes) yield [set, change];
	}

	/**
	 * What the document has by itself is accepted: another device was faster, or
	 * it was done again. What was undone is asked again.
	 */
	private settle(origin: ChangeOrigin | null) {
		const changed = new Map<ReviewSet, { done: string[]; undone: string[] }>();
		for (const [set, change] of this.all()) {
			const key = this.keyOf(set, change);
			const accepted = this.decided.get(key);
			if (accepted === false || (accepted && origin !== "undo")) continue;
			const fit = this.fit(set, change);
			const of = changed.get(set) ?? { done: [], undone: [] };
			if (!accepted && fit.state === "done") {
				this.decided.set(key, true);
				of.done.push(change.id);
			} else if (accepted && fits(fit)) {
				this.decided.delete(key);
				if (!of.undone.length) this.current = `${set.id}\u0000${change.group}`;
				of.undone.push(change.id);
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
		changes: string[],
		accepted: ReviewDecision["accepted"],
	) {
		this.options.onDecide?.({ set: set.id, changes, accepted });
	}

	private compute(): ReviewView {
		const { store } = this;
		const { blocks } = store.state;
		const last = blocks[blocks.length - 1].id;
		const groups = new Map<string, ReviewGroup>();
		const ghosts: Array<{ item: ReviewItem; at: string; start: boolean }> = [];
		const owns: Array<{ item: ReviewItem; id: string }> = [];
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
			const inPlace = !change.moved || fit.state === "conflict";
			if (position >= 0 && inPlace) {
				if (fit.state === "conflict") {
					position++;
					ghosts.push({ item, at, start: false });
				} else owns.push({ item, id });
			} else {
				if (position >= 0) leaving.push({ item, id });
				const target = this.target(set, change);
				at = target === undefined ? last : (target ?? blocks[0].id);
				position = target === null ? -1 : store.indexOf(at) * 2 + 1;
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

		const rows = new Map<string, ReviewRows>();
		const at = (id: string) => {
			let row = rows.get(id);
			if (!row) {
				row = { before: [], after: [] };
				rows.set(id, row);
			}
			return row;
		};
		// Two about the same block take turns: the current one, or the first.
		for (const { item, id } of owns) {
			const row = at(id);
			if (!row.own || item.group === current) row.own = item;
		}
		for (const { item, id } of leaving) {
			const row = at(id);
			if (!row.own && !row.leaves) row.leaves = item;
		}
		for (const { item, at: id, start } of ghosts)
			at(id)[start ? "before" : "after"].push(item);

		return {
			open: this.open,
			look: this.look,
			outcome: this.open && this.look === "after" ? this.outcome(sorted) : null,
			bar: this.options.bar !== false,
			temporary: Boolean(this.options.temporary),
			groups: sorted,
			index,
			current: index < 0 ? null : current,
			rows,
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
		this.open = open;
		this.look = "diff";
		if (open) this.show();
		else this.update();
	}

	setLook(look: ReviewLook) {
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

	step(by: number) {
		const { groups, index } = this.view;
		if (!groups.length) return;
		const next = (index + by + groups.length) % groups.length;
		this.open = true;
		this.look = "diff";
		this.goTo(groups[next].key);
	}

	/** The document with these accepted, as far as they fit when it is about all. */
	private carryOut(groups: readonly ReviewGroup[], all: boolean) {
		const now = this.store.state.blocks;
		let blocks: Block[] = now;
		const taken: ReviewGroup[] = [];
		for (const group of groups) {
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
		const from = which && which !== "all" ? -1 : index;
		const { blocks, taken } = accepted
			? this.carryOut(chosen, which === "all")
			: { blocks: this.store.state.blocks, taken: chosen };
		const bySet = new Map<ReviewSet, Set<string>>();
		const touched = new Set<string>();
		for (const group of taken) {
			const ids = bySet.get(group.set) ?? new Set();
			bySet.set(group.set, ids);
			for (const { change, key } of group.items) {
				ids.add(change.id);
				this.decided.set(key, accepted);
				if (accepted && change.after) touched.add(change.after.id);
			}
		}
		if (accepted && blocks !== this.store.state.blocks) {
			this.landed = touched;
			clearTimeout(this.landing);
			this.landing = setTimeout(() => {
				this.landed = new Set();
				this.update();
			}, LANDED_MS);
			this.store.commit(blocks, { focus: null });
		}
		this.update();
		const { groups: left } = this.view;
		if (left.length && from >= 0) {
			this.current = left[Math.min(from, left.length - 1)].key;
			if (this.open) this.show();
			else this.update();
		}
		for (const [set, ids] of bySet)
			if (ids.size) this.tell(set, [...ids], accepted);
	}
}
