/**
 * Which lines of the source are inside a code fence, kept up to date
 * without rescanning the document on every keystroke.
 *
 * `before[i]` is the fence state at the start of line `i` (0-based): 0
 * outside a fence, otherwise the id of the open fence (marker and language).
 * States are known for lines `[0, known)`; the rest is computed on demand,
 * when the editor renders those lines, or in the background. After an edit,
 * the states of the lines after it are shifted and only recomputed from the
 * edit onwards until a line's state matches its old one again.
 */
import type { ChangeDesc, Text } from "@codemirror/state";
import { closesFence, fenceOpening } from "./tokens";

export interface Fence {
	marker: string;
	lang: string;
}

export class FenceStates {
	private before = new Uint32Array(1024);
	private known = 1;
	private fences: Fence[] = [{ marker: "", lang: "" }];
	private ids = new Map<string, number>();

	/** Number of lines whose state is known. */
	get knownLines() {
		return this.known;
	}

	/** The fence with this id (ids are > 0). */
	fence(id: number): Fence {
		return this.fences[id];
	}

	/** State after `line`, given the state before it. */
	step(state: number, line: string): number {
		if (state) return closesFence(this.fences[state].marker, line) ? 0 : state;
		const open = fenceOpening(line);
		if (!open) return 0;
		const key = `${open.marker}\u0000${open.lang}`;
		let id = this.ids.get(key);
		if (id === undefined) {
			id = this.fences.length;
			this.fences.push(open);
			this.ids.set(key, id);
		}
		return id;
	}

	private reserve(size: number) {
		if (size <= this.before.length) return;
		const next = new Uint32Array(Math.max(size, this.before.length * 2));
		next.set(this.before.subarray(0, this.known));
		this.before = next;
	}

	/** State at the start of `line` (0-based, at most `doc.lines - 1`). */
	at(doc: Text, line: number): number {
		this.compute(doc, line + 1);
		return this.before[line];
	}

	/**
	 * Make the states of lines `[0, upTo)` known, scanning at most `budget`
	 * lines. Returns whether they are all known now.
	 */
	compute(doc: Text, upTo: number, budget = Number.POSITIVE_INFINITY): boolean {
		const target = Math.min(upTo, doc.lines);
		if (this.known >= target) return true;
		const stop = Math.min(target, this.known + budget);
		this.reserve(stop);
		let line = this.known - 1;
		let state = this.before[line];
		const lines = doc.iterLines(line + 1, stop);
		for (let r = lines.next(); !r.done; r = lines.next()) {
			state = this.step(state, r.value);
			this.before[++line] = state;
		}
		this.known = stop;
		return stop >= target;
	}

	/** Update the states for `changes`, which turned `oldDoc` into `doc`. */
	apply(oldDoc: Text, doc: Text, changes: ChangeDesc) {
		let firstA = -1;
		let lastA = 0;
		let lastB = 0;
		changes.iterChangedRanges((fromA, toA, _fromB, toB) => {
			if (firstA < 0) firstA = fromA;
			lastA = toA;
			lastB = toB;
		});
		if (firstA < 0) return;
		// The changed lines: [a, oldEnd] before, [a, newEnd] after.
		const a = oldDoc.lineAt(firstA).number - 1;
		const oldEnd = oldDoc.lineAt(lastA).number - 1;
		const newEnd = doc.lineAt(lastB).number - 1;
		if (this.known <= a + 1) return;
		if (this.known <= oldEnd + 1) {
			this.known = a + 1;
			return;
		}
		// Shift the known states after the change into place.
		const known = this.known + newEnd - oldEnd;
		this.reserve(known);
		this.before.copyWithin(newEnd + 1, oldEnd + 1, this.known);
		this.known = known;
		// Recompute from the change until a state matches its old value.
		let line = a;
		let state = this.before[a];
		const lines = doc.iterLines(a + 1, known);
		for (let r = lines.next(); !r.done; r = lines.next()) {
			state = this.step(state, r.value);
			line++;
			if (line >= known) break;
			if (line > newEnd && this.before[line] === state) break;
			this.before[line] = state;
		}
	}
}
