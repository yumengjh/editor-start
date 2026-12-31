import { edit } from "@yumg/yueditor/edit";
import {
	applyChanges,
	blockIdOf,
	makeChanges,
	type ReviewChange,
} from "@yumg/yueditor/review";
import type { AgentEditor, Decision } from "../editor";
import type { DocBlock } from "../types";
import type { Asked, Proposal } from "./host";
import { changesOf } from "./propose";
import type { Proposed, Tally } from "./types";

interface Set_ {
	id: string;
	by: string;
	changes: ReviewChange[];
	/** By the id of a change. */
	decided: Map<string, boolean>;
	/** By a mark: the blocks that were changed for it. */
	marks: Map<string, Set<string>>;
	/** Blocks of which it was taken back. */
	withdrawn: Set<string>;
	/** By the id of a change: the run that proposed something else there. */
	over: Map<string, string>;
}

interface Draft {
	by: string;
	abouts: Proposal[];
	/** Blocks this run has to do with. */
	touched: Set<string>;
	changes: ReviewChange[];
	/** Those of them that are not shown as they are now. */
	open: Set<string>;
	marks: Map<string, Set<string>>;
}

const SOURCE = "agent";

/** The marks a block was changed for, for the one that changes it after that. */
function inherit(from: Draft["marks"], to: Draft["marks"], id: string) {
	for (const [mark, blocks] of from)
		if (blocks.has(id)) to.set(mark, (to.get(mark) ?? new Set()).add(id));
}

/**
 * What runs propose, on its way to the review of the editor. The document has
 * none of it; a model goes on from what it, and those before it, proposed.
 */
export class Proposals {
	private sets: Set_[] = [];
	/** Blocks that are asked about again: the old words are not to be accepted. */
	private busy: readonly string[] = [];
	private shownBusy = "";
	/** Runs of which something is on its way to be seen. */
	private readonly fresh = new Set<string>();
	private turn = 0;
	private readonly drafts = new Map<string, Draft>();
	/** Runs of a version of the conversation that is not the open one. */
	private aside: ReadonlySet<string> = new Set();
	/** The page goes to what comes. */
	private follows = false;

	constructor(
		private readonly editor: AgentEditor,
		private readonly onDecide: (decision: Decision) => void,
		/** Something of a run is there to be seen. */
		private readonly onShown: (run: string) => void = () => {},
	) {}

	/** The document with all that waits, and all that was not shown yet. */
	blocks(): DocBlock[] {
		const anew = this.replaced();
		const waiting = [
			...this.sets.flatMap((set) =>
				this.left(set).filter((change) => !anew.has(blockIdOf(change))),
			),
			...[...this.drafts.values()].flatMap(({ changes }) => changes),
			// None of several versions is the one.
		].filter(({ option }) => option === undefined);
		const blocks = this.editor.getBlocks();
		return waiting.length ? applyChanges(blocks, waiting) : blocks;
	}

	/** Blocks that a run at work has changed anew. */
	private replaced(): Set<string> {
		return new Set(
			[...this.drafts.values()].flatMap(({ touched }) => [...touched]),
		);
	}

	/** What it proposed, but for what another one has there now. */
	private own = ({ changes, over }: Set_) =>
		changes.filter(({ id }) => {
			const by = over.get(id);
			return by === undefined || this.aside.has(by);
		});

	private left = (set: Set_) =>
		this.aside.has(set.id)
			? []
			: this.own(set).filter(({ id }) => !set.decided.has(id));

	/** Of one that is aside only what the document has, or was refused. */
	private shown = (set: Set_) =>
		this.own(set).filter(
			({ id }) => !this.aside.has(set.id) || set.decided.has(id),
		);

	/**
	 * What these proposed is out of the text while another version of the
	 * conversation is open, and comes back with them. What was accepted stays.
	 */
	setAside(runs: ReadonlySet<string>) {
		const same =
			runs.size === this.aside.size &&
			[...runs].every((id) => this.aside.has(id));
		if (same) return;
		const touched = this.sets.some(
			({ id }) => runs.has(id) !== this.aside.has(id),
		);
		this.aside = new Set(runs);
		// These were there before: nobody wants to be taken to all of them.
		this.follows = false;
		if (touched) void this.show(true);
	}

	/** `stay`: the page is not to go to what is shown of it. */
	propose(
		run: string,
		by: string,
		next: DocBlock[],
		about: Proposal,
		stay = false,
	) {
		const before = this.blocks();
		const now = new Set([
			...makeChanges(before, next, new Set(about.moved)).map(blockIdOf),
			...(about.versions ?? []).map(blockIdOf),
		]);
		const draft: Draft = this.drafts.get(run) ?? {
			by,
			abouts: [],
			touched: new Set(),
			changes: [],
			open: new Set(),
			marks: new Map(),
		};
		this.drafts.set(run, draft);
		draft.abouts.push(about);
		for (const id of now) {
			draft.touched.add(id);
			draft.open.add(id);
			// It goes on from what another one at work has there, whose it is no more.
			for (const [other, each] of this.drafts) {
				if (other === run || !each.touched.has(id)) continue;
				each.touched.delete(id);
				each.open.delete(id);
				each.changes = each.changes.filter(
					(change) => blockIdOf(change) !== id,
				);
				inherit(each.marks, draft.marks, id);
			}
		}
		for (const mark of about.marks) {
			const blocks = draft.marks.get(mark) ?? new Set();
			draft.marks.set(mark, blocks);
			for (const id of now) blocks.add(id);
		}
		draft.changes = changesOf(
			this.editor.getBlocks(),
			next,
			draft.abouts,
		).filter((change) => draft.touched.has(blockIdOf(change)));
		// It went on to another place: with the ones before it is done.
		const done = [...draft.open].filter((id) => !now.has(id));
		if (done.length) this.publish(run, draft, new Set(done), stay);
	}

	/** Shows what it was at last, though it may come back to it. */
	settle(run: string) {
		const draft = this.drafts.get(run);
		if (draft?.open.size) this.publish(run, draft, new Set(draft.open), false);
	}

	/** Shows what is left of it. What it says of it, unless there is nothing. */
	finish(run: string, stay = false): Proposed | null {
		const draft = this.drafts.get(run);
		if (draft) {
			this.drafts.delete(run);
			// Not those that were shown before: they may be decided on by now.
			if (draft.open.size) this.publish(run, draft, new Set(draft.open), stay);
		}
		const set = this.sets.find(({ id }) => id === run);
		if (!set || !this.own(set).length) return null;
		const whys = [...new Set(set.changes.flatMap(({ why }) => why ?? []))];
		const about = whys.join("；");
		return {
			set: run,
			changes: set.changes.map(({ id }) => id),
			block: blockIdOf(set.changes[0]),
			about: about.length > 300 ? `${about.slice(0, 300)}…` : about,
		};
	}

	/** Words of an answer, for after a block or for the end. */
	insert(id: string, by: string, markdown: string, after: string | null) {
		const blocks = this.blocks();
		const there = after !== null && blocks.some((block) => block.id === after);
		const edited = edit(
			blocks,
			[there ? { do: "insert", after, markdown } : { do: "append", markdown }],
			// Someone pressed the button for it: a formula with a mistake comes, too.
			{ asIs: true },
		);
		if (edited.wrong !== undefined) return;
		const next = edited.blocks.map((block) =>
			typeof block === "number" ? blocks[block] : block,
		);
		this.propose(id, by, next, {
			why: "",
			reasons: {},
			together: {},
			moved: [],
			marks: [],
		});
		const made = this.finish(id);
		if (made) this.editor.scrollToBlock(there ? after : made.block, "center");
	}

	private publish(
		run: string,
		draft: Draft,
		ready: ReadonlySet<string>,
		stay: boolean,
	) {
		const mine = (change: ReviewChange) => ready.has(blockIdOf(change));
		for (const id of ready) draft.open.delete(id);
		const old = this.sets.find(({ id }) => id === run);
		const set: Set_ = {
			id: run,
			by: draft.by,
			changes: [
				// One that is done with, and that the document has or was refused.
				...(old?.changes.filter((change) => !mine(change)) ?? []),
				...draft.changes.filter(mine),
			],
			decided: old?.decided ?? new Map(),
			marks: draft.marks,
			withdrawn: new Set(
				[...(old?.withdrawn ?? [])].filter((id) => !ready.has(id)),
			),
			over: old?.over ?? new Map(),
		};
		for (const { id } of draft.changes.filter(mine)) {
			set.decided.delete(id);
			set.over.delete(id);
		}
		// What stood there was for these marks, and what comes in its stead is, too.
		for (const other of this.sets)
			if (other.id !== run)
				for (const change of this.left(other))
					if (mine(change)) inherit(other.marks, set.marks, blockIdOf(change));
		this.sets = [
			...this.sets
				.filter(({ id }) => id !== run)
				// What it has changed anew is no longer proposed as it was before.
				.map((each) => {
					const gone = this.left(each).filter(mine);
					if (!gone.length) return each;
					const over = new Map(each.over);
					for (const { id } of gone) over.set(id, run);
					return { ...each, over };
				}),
			set,
		];
		this.fresh.add(run);
		void this.show(stay);
	}

	/**
	 * Whether the page goes to what is proposed from now on. Said once for each
	 * answer: who has scrolled away from the last one is taken along again.
	 */
	follow(on: boolean) {
		if (!on && !this.follows) return;
		this.follows = false;
		if (this.sets.some((set) => this.left(set).length)) void this.show(true);
		this.follows = on;
	}

	/** While these are done once more, what was proposed for them only stands there. */
	hold(blocks: readonly string[]) {
		this.busy = blocks;
		if (this.busyNow().join() !== this.shownBusy) void this.show(!this.follows);
	}

	private busyNow() {
		const left = new Set(
			this.sets.flatMap((set) => this.left(set).map(blockIdOf)),
		);
		return this.busy.filter((id) => left.has(id)).sort();
	}

	private async show(stay: boolean) {
		const turn = ++this.turn;
		const busy = this.busyNow();
		this.shownBusy = busy.join();
		const sets = this.sets.flatMap((set) => {
			const changes = this.left(set);
			return changes.length ? [{ id: set.id, by: set.by, changes }] : [];
		});
		await this.editor.review.show(sets, {
			source: SOURCE,
			stay,
			follow: this.follows,
			busy,
			onDecide: (decision) => this.decide(decision),
		});
		// Another one took its place before it was there.
		if (turn !== this.turn) return;
		const runs = [...this.fresh];
		this.fresh.clear();
		for (const run of runs) this.onShown(run);
	}

	private decide(decision: Decision) {
		const set = this.sets.find(({ id }) => id === decision.set);
		if (!set) return;
		for (const id of decision.changes)
			if (decision.accepted === null) set.decided.delete(id);
			else set.decided.set(id, decision.accepted);
		this.onDecide(decision);
	}

	/** Whether all that was changed for a mark is accepted. */
	marksOf(run: string): { mark: string; done: boolean }[] {
		const set = this.sets.find(({ id }) => id === run);
		if (!set || this.drafts.has(run)) return [];
		return [...set.marks.keys()].map((mark) => {
			// Of a block only what was proposed last counts.
			const last = new Map<string, Set_>();
			for (const each of this.sets)
				for (const change of this.shown(each)) {
					const id = blockIdOf(change);
					if (each.marks.get(mark)?.has(id)) last.set(id, each);
				}
			const all = [...last].map(([id, each]) => {
				const changes = this.own(each).filter(
					(change) => blockIdOf(change) === id,
				);
				const yes = ({ id }: ReviewChange) => each.decided.get(id) === true;
				// Of several versions of a block one is enough.
				return changes.some(({ option }) => option !== undefined)
					? changes.some(yes)
					: changes.every(yes);
			});
			return { mark, done: all.length > 0 && all.every(Boolean) };
		});
	}

	/** Blocks something was proposed for because of a mark. */
	blocksOf(mark: string): string[] {
		return [
			...new Set(
				this.sets.flatMap(({ marks }) => [...(marks.get(mark) ?? [])]),
			),
		];
	}

	/** Blocks that were changed for a mark, also anew, and wait. */
	waitsFor(mark: string): string[] {
		const blocks = new Set(this.blocksOf(mark));
		return [
			...new Set(
				this.sets.flatMap((set) =>
					this.left(set)
						.map(blockIdOf)
						.filter((id) => blocks.has(id)),
				),
			),
		];
	}

	/** All that was proposed, as it stands now: also what is not shown yet. */
	all(): { run: string; change: ReviewChange; state: Asked["state"] }[] {
		const anew = this.replaced();
		const shown = this.sets.flatMap((set) =>
			this.shown(set).flatMap((change) => {
				const is = set.decided.get(change.id);
				if (is === undefined && anew.has(blockIdOf(change))) return [];
				const state =
					is === undefined ? "waiting" : is ? "accepted" : "rejected";
				return [{ run: set.id, change, state } as const];
			}),
		);
		const coming = [...this.drafts].flatMap(([run, { changes, open }]) => {
			const decided = this.sets.find(({ id }) => id === run)?.decided;
			return changes
				.filter(
					(change) => open.has(blockIdOf(change)) || !decided?.has(change.id),
				)
				.map((change) => ({ run, change, state: "waiting" }) as const);
		});
		return [...shown, ...coming];
	}

	/**
	 * Takes back what nobody has decided on at these blocks, and what is to be
	 * decided on as one with it. Says of which blocks that is.
	 */
	withdraw(blocks: readonly string[]): string[] {
		const waiting = this.all().filter(({ state }) => state === "waiting");
		const groupOf = ({ run, change }: (typeof waiting)[number]) =>
			`${run} ${change.group}`;
		const groups = new Set(
			waiting
				.filter(({ change }) => blocks.includes(blockIdOf(change)))
				.map(groupOf),
		);
		const gone = new Set(
			waiting
				.filter((each) => groups.has(groupOf(each)))
				.map(({ change }) => blockIdOf(change)),
		);
		if (!gone.size) return [];
		const goes = (change: ReviewChange) => gone.has(blockIdOf(change));
		for (const draft of this.drafts.values()) {
			draft.changes = draft.changes.filter((change) => !goes(change));
			for (const id of gone) {
				draft.touched.delete(id);
				draft.open.delete(id);
				for (const each of draft.marks.values()) each.delete(id);
			}
		}
		this.sets = this.sets.map((set) => {
			const taken = this.left(set).filter(goes).map(blockIdOf);
			if (!taken.length) return set;
			const changes = set.changes.filter(
				(change) => set.decided.has(change.id) || !goes(change),
			);
			const still = new Set(changes.map(blockIdOf));
			for (const each of set.marks.values())
				for (const id of taken) if (!still.has(id)) each.delete(id);
			const withdrawn = new Set([...set.withdrawn, ...taken]);
			return { ...set, changes, withdrawn };
		});
		// To stay would be to stop there, with others that are not seen yet.
		void this.show(!this.follows);
		return [...gone];
	}

	/** What nobody has decided on, for the model to know. */
	waiting(): { set: string; blocks: string[] }[] {
		return this.sets.flatMap((set) => {
			const blocks = [...new Set(this.left(set).map(blockIdOf))];
			return blocks.length ? [{ set: set.id, blocks }] : [];
		});
	}

	/** By block: several versions of one are one thing to decide on. */
	tally(run: string): Tally {
		const set = this.sets.find(({ id }) => id === run);
		const tally = { left: 0, accepted: 0, rejected: 0, withdrawn: 0 };
		if (!set) return tally;
		tally.withdrawn = set.withdrawn.size;
		const blocks = new Map<string, "left" | "accepted" | "rejected">();
		for (const change of this.own(set)) {
			const id = blockIdOf(change);
			const is = set.decided.get(change.id);
			const now = is === undefined ? "left" : is ? "accepted" : "rejected";
			const old = blocks.get(id);
			if (old !== "accepted" && !(old === "left" && now === "rejected"))
				blocks.set(id, now);
		}
		for (const each of blocks.values()) tally[each]++;
		return tally;
	}

	/** The first block of it that waits, or the first. */
	firstOf(run: string): string | undefined {
		const set = this.sets.find(({ id }) => id === run);
		const first = set && (this.left(set)[0] ?? this.own(set)[0]);
		return first && blockIdOf(first);
	}

	/** They are put away with the document. */
	end() {
		this.drafts.clear();
		this.sets = [];
		this.editor.review.close(SOURCE);
	}
}
