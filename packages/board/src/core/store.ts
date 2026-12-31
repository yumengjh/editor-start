import { type Lookup, lookupIn } from "./geometry";
import {
	type BoardBackground,
	type BoardData,
	type BoardElement,
	groupOf,
} from "./model";

interface Snapshot {
	elements: readonly BoardElement[];
	background: BoardBackground;
}

export type ChangeOrigin = "edit" | "undo" | "redo" | "set";

const LIMIT = 200;

/** The document of one board, its selection and its undo history. */
export class BoardStore {
	private now: Snapshot;
	private past: Snapshot[] = [];
	private future: Snapshot[] = [];
	/** The document before an edit in progress, such as a drag. */
	private before: Snapshot | null = null;
	private find: Lookup | null = null;
	private picked: ReadonlySet<string> = new Set();
	revision = 0;

	constructor(
		data: BoardData,
		private readonly fallback: BoardBackground,
		private readonly notify: (origin: ChangeOrigin | null) => void,
	) {
		this.now = this.snapshotOf(data);
	}

	private snapshotOf(data: BoardData): Snapshot {
		return {
			elements: data.elements,
			background: data.background ?? this.fallback,
		};
	}

	get elements() {
		return this.now.elements;
	}
	get background() {
		return this.now.background;
	}
	get data(): BoardData {
		return {
			version: 1,
			background: this.now.background,
			elements: this.now.elements,
		};
	}
	readonly lookup: Lookup = (id) => {
		this.find ??= lookupIn(this.now.elements);
		return this.find(id);
	};

	get selection() {
		return this.picked;
	}
	get selected(): BoardElement[] {
		return this.now.elements.filter((el) => this.picked.has(el.id));
	}
	select(ids: Iterable<string>) {
		const next = new Set([...ids].filter((id) => this.lookup(id)));
		// Of a picture all of it.
		const groups = new Set(
			[...next].map((id) => groupOf(this.lookup(id))).filter(Boolean),
		);
		if (groups.size)
			for (const el of this.now.elements)
				if (groups.has(groupOf(el))) next.add(el.id);
		if (
			next.size === this.picked.size &&
			[...next].every((id) => this.picked.has(id))
		)
			return;
		this.picked = next;
		this.notify(null);
	}

	private set(next: Snapshot) {
		this.now = next;
		this.find = null;
		if ([...this.picked].some((id) => !this.lookup(id)))
			this.picked = new Set([...this.picked].filter((id) => this.lookup(id)));
	}

	/** Show an edit in progress. It becomes one undo step with `commit()`. */
	preview(elements: readonly BoardElement[]) {
		this.before ??= this.now;
		this.set({ ...this.now, elements });
		this.notify(null);
	}

	/** Finish the edit in progress, or make one in a single step. */
	commit(elements: readonly BoardElement[] = this.now.elements) {
		const before = this.before ?? this.now;
		this.before = null;
		if (elements === before.elements) {
			if (this.now !== before) {
				this.set(before);
				this.notify(null);
			}
			return;
		}
		this.push(before, { ...this.now, elements });
	}

	/** Drop the edit in progress. */
	cancel() {
		if (!this.before) return;
		this.set(this.before);
		this.before = null;
		this.notify(null);
	}

	setBackground(background: BoardBackground) {
		this.commit();
		if (background !== this.now.background)
			this.push(this.now, { ...this.now, background });
	}

	private push(before: Snapshot, next: Snapshot) {
		this.past.push(before);
		if (this.past.length > LIMIT) this.past.shift();
		this.future = [];
		this.set(next);
		this.revision++;
		this.notify("edit");
	}

	/** Change elements by id. */
	patch(change: (el: BoardElement) => BoardElement, ids = this.picked) {
		return this.now.elements.map((el) => (ids.has(el.id) ? change(el) : el));
	}

	/** Something is being edited that is not an undo step yet. */
	get pending() {
		return this.before !== null;
	}
	get canUndo() {
		return this.past.length > 0 || this.pending;
	}
	get canRedo() {
		return this.future.length > 0;
	}
	undo() {
		this.step(this.past, this.future, "undo");
	}
	redo() {
		this.step(this.future, this.past, "redo");
	}
	private step(from: Snapshot[], to: Snapshot[], origin: "undo" | "redo") {
		this.cancel();
		const next = from.pop();
		if (!next) return;
		to.push(this.now);
		this.set(next);
		this.revision++;
		this.notify(origin);
	}

	/** Replace the document and forget the undo history. */
	reset(data: BoardData) {
		this.before = null;
		this.past = [];
		this.future = [];
		this.set(this.snapshotOf(data));
		this.revision++;
		this.notify("set");
	}
}
