import { follow } from "./follow";
import type { DocBlock, Mark, MarkPart, MarkStore, Place } from "./types";

/** What the text does to marks is written down together, not letter by letter. */
const LATER_MS = 800;

/** A mark as it was, to put back. It follows the text like the others. */
export interface Kept {
	mark: Mark;
}

/** `randomUUID` is only there on secure pages, and a phone may open one that is not. */
const newId = () =>
	globalThis.crypto?.randomUUID?.() ??
	`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const byNumber = (a: Mark, b: Mark) => a.no - b.no;

export function placeOf(part: MarkPart): Place {
	if (part.kind === "block") return { kind: "block", block: part.block };
	const { block } = part;
	return part.kind === "text"
		? { kind: "text", block, from: part.from, to: part.to }
		: { kind: "cells", block, from: part.from, to: part.to };
}

/** Where its words are now, without those that are gone. */
export const foundPlaces = (mark: Mark): Place[] =>
	mark.parts.filter((part) => !part.lost).map(placeOf);

/** Counts what is on its way to the store: the same mark can be there twice. */
class Sending {
	private readonly counts = new Map<string, number>();
	has = (id: string) => this.counts.has(id);
	begin(ids: readonly string[]) {
		for (const id of ids) this.counts.set(id, (this.counts.get(id) ?? 0) + 1);
	}
	end(ids: readonly string[]) {
		for (const id of ids) {
			const left = (this.counts.get(id) ?? 1) - 1;
			if (left) this.counts.set(id, left);
			else this.counts.delete(id);
		}
	}
}

interface MarkListOptions {
	doc: string;
	blocks: DocBlock[];
	store?: MarkStore;
	/** They came from the store, or another device changed them. */
	onArrive(): void;
	/** Somebody writes in this one: what is stored does not replace it. */
	isWriting(id: string): boolean;
}

/** The marks of one document, and how they get to the store and back. */
export class MarkList {
	readonly doc: string;
	marks: Mark[] = [];
	/** The document that `marks` fit. */
	blocks: DocBlock[];
	/** The highest number that was given: one that was removed is not given again. */
	private last = 0;
	/** Changed here and not stored yet; "moved": only by the text. */
	private readonly unsaved = new Map<string, "changed" | "moved">();
	private readonly unremoved = new Set<string>();
	private readonly sending = new Sending();
	private readonly gone = new Set<string>();
	private readonly kept = new Set<Kept>();
	private readonly unsubscribe?: () => void;
	private timer?: ReturnType<typeof setTimeout>;
	private loads = 0;
	private ended = false;

	constructor(private readonly options: MarkListOptions) {
		this.doc = options.doc;
		this.blocks = options.blocks;
		this.unsubscribe = options.store?.subscribe?.(this.doc, () => this.load());
	}

	get = (id: string): Mark | undefined =>
		this.marks.find((mark) => mark.id === id);

	/* ------------------------------ changes ------------------------------ */

	add(parts: MarkPart[], note?: string, by: Mark["by"] = "me"): Mark {
		const mark: Mark = {
			id: newId(),
			no: ++this.last,
			parts,
			...(note ? { note } : null),
			by,
			at: Date.now(),
		};
		this.put(mark);
		return mark;
	}

	setParts(id: string, parts: MarkPart[]) {
		const mark = this.get(id);
		if (mark) this.put({ ...mark, parts });
	}

	/** Stored a little later, for it is called for every letter. */
	setNote(id: string, note: string) {
		const mark = this.get(id);
		if (!mark || (mark.note ?? "") === note) return;
		const { note: _, ...rest } = mark;
		this.replace(note ? { ...rest, note } : rest);
		this.unsaved.set(id, "changed");
		this.later();
	}

	remove(id: string) {
		this.removeAll([id]);
	}

	/** Together, to be stored as one. */
	removeAll(ids: readonly string[]) {
		const all = new Set(ids.filter(this.get));
		if (!all.size) return;
		this.marks = this.marks.filter((mark) => !all.has(mark.id));
		for (const id of all) {
			this.unsaved.delete(id);
			this.gone.add(id);
			this.unremoved.add(id);
		}
		this.save();
	}

	/** Takes back one that was only just added, with its number. */
	drop(id: string) {
		const mark = this.get(id);
		this.remove(id);
		if (mark?.no === this.last) this.last--;
	}

	/** To put it back later, however the text goes on. */
	keep(mark: Mark): Kept {
		const kept = { mark };
		this.kept.add(kept);
		return kept;
	}
	forget = (kept: Kept) => void this.kept.delete(kept);
	putBack(...all: Kept[]) {
		for (const kept of all) {
			this.forget(kept);
			this.last = Math.max(this.last, kept.mark.no);
			this.set(kept.mark);
		}
		this.save();
	}

	private put(mark: Mark) {
		this.set(mark);
		this.save();
	}

	private set(mark: Mark) {
		this.gone.delete(mark.id);
		this.unremoved.delete(mark.id);
		if (this.get(mark.id)) this.replace(mark);
		else this.marks = [...this.marks, mark].sort(byNumber);
		this.unsaved.set(mark.id, "changed");
	}

	private replace(mark: Mark) {
		this.marks = this.marks.map((old) => (old.id === mark.id ? mark : old));
	}

	/** The text changed; whether any mark did. */
	moved(blocks: DocBlock[]): boolean {
		const before = this.blocks;
		if (blocks === before) return false;
		this.blocks = blocks;
		for (const kept of this.kept)
			[kept.mark] = follow([kept.mark], before, blocks);
		const next = follow(this.marks, before, blocks);
		if (next === this.marks) return false;
		const old = new Set(this.marks);
		this.marks = next;
		for (const mark of next)
			if (!old.has(mark) && !this.unsaved.has(mark.id))
				this.unsaved.set(mark.id, "moved");
		this.later();
		return true;
	}

	/* ------------------------------- store ------------------------------- */

	load() {
		const { store } = this.options;
		if (!store || this.ended) return;
		const turn = ++this.loads;
		const arrive = (marks: Mark[]) => {
			// Asked again meanwhile, or this document was left.
			if (!this.ended && turn === this.loads) this.merge(marks);
		};
		try {
			const found = store.load(this.doc);
			// Right away where it can be: nothing appears a moment later.
			if (Array.isArray(found)) arrive(found);
			else found.then(arrive).catch(report);
		} catch (error) {
			report(error);
		}
	}

	private merge(found: Mark[]) {
		const { isWriting } = this.options;
		const mine = new Map(this.marks.map((mark) => [mark.id, mark]));
		const next: Mark[] = [];
		// The text may have been changed where nobody looked after them.
		for (const theirs of follow(found, [], this.blocks)) {
			const { id } = theirs;
			const own = mine.get(id);
			mine.delete(id);
			if (this.gone.has(id)) {
				// Another device wrote it once more, not knowing.
				if (!this.sending.has(id)) this.unremoved.add(id);
			} else if (!own) next.push(theirs);
			else if (isWriting(id) || this.isAhead(id)) next.push(own);
			else if (this.unsaved.get(id) === "moved")
				next.push({ ...theirs, parts: own.parts });
			else next.push(theirs);
		}
		// Added while this was on its way, or removed elsewhere.
		for (const [id, own] of mine) {
			if (isWriting(id)) this.unsaved.set(id, "changed");
			if (this.isAhead(id)) next.push(own);
			else this.unsaved.delete(id);
		}
		this.marks = this.numbered(next);
		if (this.unsaved.size || this.unremoved.size) this.later();
		this.options.onArrive();
	}

	private isAhead = (id: string) =>
		this.unsaved.get(id) === "changed" || this.sending.has(id);

	/** Two devices gave the same number: the later mark takes the next one. */
	private numbered(marks: Mark[]): Mark[] {
		this.last = Math.max(this.last, ...marks.map(({ no }) => no));
		const taken = new Set<number>();
		return [...marks]
			.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
			.map((mark) => {
				if (!taken.has(mark.no)) {
					taken.add(mark.no);
					return mark;
				}
				this.unsaved.set(mark.id, "changed");
				return { ...mark, no: ++this.last };
			})
			.sort(byNumber);
	}

	private later() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.save(), LATER_MS);
	}

	/** Whatever is not stored yet, now: the page may be about to close. */
	save() {
		clearTimeout(this.timer);
		const { store } = this.options;
		const marks = this.marks.filter(({ id }) => this.unsaved.has(id));
		const removed = [...this.unremoved];
		this.unsaved.clear();
		this.unremoved.clear();
		if (!store) return;
		if (marks.length)
			void this.send(
				marks.map(({ id }) => id),
				() => store.put(this.doc, marks),
				(id) => {
					if (this.get(id)) this.unsaved.set(id, "changed");
				},
			);
		if (removed.length)
			void this.send(
				removed,
				() => store.remove(this.doc, removed),
				(id) => {
					if (this.gone.has(id)) this.unremoved.add(id);
				},
			);
	}

	/** What could not be stored goes along with the next time. */
	private async send(
		ids: string[],
		write: () => void | Promise<void>,
		again: (id: string) => void,
	) {
		this.sending.begin(ids);
		try {
			await write();
		} catch (error) {
			report(error);
			ids.forEach(again);
		} finally {
			this.sending.end(ids);
		}
	}

	end() {
		this.save();
		this.ended = true;
		this.unsubscribe?.();
	}
}

const report = (error: unknown) => console.error("[yueagent]", error);
