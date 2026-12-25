import type { Block } from "../../model/types";
import type { ReviewChange } from "../../review/changes";
import { blockIdOf } from "../../review/changes";
import { movedPositions } from "../../source/align";
import { BlockOrder } from "../../versions/integration/apply";

/** The start of the document, where a block would be. */
const START = "";

/** Something between two blocks of the document. */
interface Spot {
	/** The block that would be here, or was. */
	readonly id: string;
	/** Of the change that puts it here, or that took it away. */
	readonly key?: string;
	readonly set?: string;
	/** It was here. Otherwise it is to come here. */
	readonly was?: true;
	/** A block can have left several places: the higher, the later. */
	readonly n: number;
}

let count = 0;
/** Names to find them by. */
const comes = (key: string) => `to ${key}`;
const leaves = (id: string) => `was ${id}`;

/**
 * Where everything is on the page. The document says how its blocks follow one
 * another; this says what is between them: the places where proposed blocks
 * would go, and those that blocks have left.
 *
 * A place is found once, when a change is proposed, and is kept from then on.
 * To look for it anew each time (after which block that is still there?) gives
 * another answer after every decision, and then things jump about that nobody
 * touched.
 */
export class Layout {
	private built: BlockOrder | null = null;

	private constructor(
		private readonly from: readonly Block[],
		/** What follows a block, up to the next one, in order. */
		private readonly after: Map<string, readonly Spot[]>,
	) {}

	/** Made only when it is needed: this is told of every key in a long text. */
	private get order(): BlockOrder {
		this.built ??= new BlockOrder(this.from);
		return this.built;
	}

	static of(blocks: readonly Block[]): Layout {
		return new Layout(blocks, new Map());
	}

	/** To try something out in. */
	copy(blocks: readonly Block[]): Layout {
		return new Layout(blocks, new Map(this.after));
	}

	blocks(): Block[] {
		return this.built ? this.built.blocks() : [...this.from];
	}

	get(id: string): Block | undefined {
		return this.order.get(id)?.block;
	}

	/** Another content for a block that is there. */
	set(block: Block) {
		const node = this.order.get(block.id);
		if (node) node.block = block;
	}

	/* ------------------------------- places ------------------------------- */

	private find(fits: (spot: Spot) => boolean): [string, number] | null {
		let found: [string, number] | null = null;
		// The last one that was made. They move from block to block, so the order
		// they are listed in says nothing.
		let last = -1;
		for (const [host, spots] of this.after)
			spots.forEach((spot, i) => {
				if (spot.n <= last || !fits(spot)) return;
				last = spot.n;
				found = [host, i];
			});
		return found;
	}

	/** Where a change puts its block, or the last place a block has left. */
	private found: Map<string, [host: string, at: number, n: number]> | null =
		null;

	private look(name: string): [string, number] | null {
		if (!this.found) {
			this.found = new Map();
			for (const [host, spots] of this.after)
				spots.forEach((spot, i) => {
					this.note(spot, host, i);
				});
		}
		const at = this.found.get(name);
		return at ? [at[0], at[1]] : null;
	}
	private note(spot: Spot, host: string, at: number) {
		const name = spot.was ? leaves(spot.id) : comes(spot.key as string);
		const known = this.found?.get(name);
		if (!known || known[2] < spot.n) this.found?.set(name, [host, at, spot.n]);
	}

	/** Behind all that is there. The others stay as they are. */
	private append(host: string, spot: Spot) {
		const spots = [...(this.after.get(host) ?? []), spot];
		this.after.set(host, spots);
		this.note(spot, host, spots.length - 1);
	}

	private put(host: string, spots: readonly Spot[]) {
		this.found = null;
		if (spots.length) this.after.set(host, spots);
		else this.after.delete(host);
	}

	/** Gives a change its place, if it has none yet. In the order of its set. */
	add(key: string, set: string, change: ReviewChange) {
		if (this.look(comes(key))) return;
		const spot: Spot = { id: blockIdOf(change), key, set, n: count++ };
		for (const id of change.place) {
			if (id === null || (id !== spot.id && this.order.get(id))) {
				const host = id ?? START;
				this.append(host, spot);
				return;
			}
			// One that is only proposed with it, or one that is gone.
			const near =
				this.find((each) => each.id === id && each.set === set && !each.was) ??
				this.look(leaves(id));
			if (!near) continue;
			const [host, at] = near;
			const spots = this.after.get(host) ?? [];
			let to = at + 1;
			while (spots[to]?.set === set && !spots[to].was) to++;
			this.put(host, [...spots.slice(0, to), spot, ...spots.slice(to)]);
			return;
		}
		const host = this.order.end?.block.id ?? START;
		this.append(host, spot);
	}

	/**
	 * Where a change is shown: after which block (null: before the first), and
	 * how far behind it. For one that puts nothing, where its block was.
	 */
	at(key: string, id: string): { after: string | null; rank: number } | null {
		const found = this.look(comes(key)) ?? this.look(leaves(id));
		return found && { after: found[0] || null, rank: found[1] };
	}

	/**
	 * Whether a block is where this change wants it. Not while something that is
	 * still `due` would come between: it goes past that.
	 */
	inPlace(key: string, id: string, due: (key: string) => boolean): boolean {
		const found = this.look(comes(key));
		const node = this.order.get(id);
		if (!found || !node) return false;
		const [host, at] = found;
		const spots = this.after.get(host) ?? [];
		const between =
			host === id
				? spots.slice(0, at)
				: host === (node.previous?.block.id ?? START)
					? spots.slice(at + 1)
					: null;
		return Boolean(
			between?.every((spot) => spot.was || !spot.key || !due(spot.key)),
		);
	}

	/* ------------------------------ decisions ----------------------------- */

	/** Takes a block out of the row; what followed it follows the one before. */
	private lift(id: string, mark?: Spot) {
		const host = this.order.get(id)?.previous?.block.id ?? START;
		this.put(host, [
			...(this.after.get(host) ?? []),
			...(mark ? [mark] : []),
			...(this.after.get(id) ?? []),
		]);
		this.after.delete(id);
		this.order.delete(id);
	}

	/** Puts it at a spot: instead of it where it was, or behind it. */
	private settle(block: Block, [host, at]: [string, number]) {
		const spots = this.after.get(host) ?? [];
		const to = spots[at].was ? at : at + 1;
		this.put(host, spots.slice(0, to));
		this.put(block.id, spots.slice(at + 1));
		this.order.insert(block, this.order.get(host) ?? null);
	}

	/** What the change does to where blocks are. `block`: what is there then; null: none. */
	make(key: string, set: string, change: ReviewChange, block: Block | null) {
		const id = blockIdOf(change);
		const there = this.order.get(id);
		if (!block) {
			if (there) this.lift(id, { id, key, was: true, n: count++ });
			return;
		}
		if (there) {
			there.block = block;
			if (!change.moved || !change.before) return;
			this.add(key, set, change);
			this.lift(id, { id, key, was: true, n: count++ });
		}
		const spot = () => this.look(comes(key)) ?? this.look(leaves(id));
		if (!spot()) this.add(key, set, change);
		const to = spot();
		if (to) this.settle(block, to);
	}

	/** The way back. `block`: as it was before; null: it was not there. */
	unmake(key: string, change: ReviewChange, block: Block | null) {
		const id = blockIdOf(change);
		const there = this.order.get(id);
		if (!block) {
			if (there) {
				// One that had been deleted has no place of its own to go back to.
				const own = this.look(comes(key));
				this.lift(id, own ? undefined : { id, was: true, n: count++ });
			}
			return;
		}
		if (there) {
			there.block = block;
			if (!change.moved) return;
		}
		const left =
			this.find((each) => each.key === key && Boolean(each.was)) ??
			(there ? null : this.find((each) => each.id === id && Boolean(each.was)));
		if (!left) return;
		if (!there) {
			this.settle(block, left);
			return;
		}
		this.lift(id);
		const again = this.find((each) => each.key === key && Boolean(each.was));
		if (again) this.settle(block, again);
	}

	/**
	 * A block as it was, for what the user did themselves: there is no change
	 * that knows its place. `block`: null: it was not there. `place`: what it
	 * came after, the nearest first; without it, it stays where it is.
	 */
	restore(id: string, block: Block | null, place?: ReviewChange["place"]) {
		const there = this.order.get(id);
		if (!block) {
			if (there) this.lift(id, { id, was: true, n: count++ });
			return;
		}
		if (there) {
			there.block = block;
			if (!place) return;
		}
		const near = (place ?? []).find(
			(each) => each === null || this.order.get(each),
		);
		const left = [...this.after].flatMap(([host, spots]) =>
			spots.flatMap((spot) =>
				spot.id === id && spot.was ? [{ host, spot }] : [],
			),
		);
		// The one it left last.
		left.sort((a, b) => b.spot.n - a.spot.n);
		let to = (left.find(({ host }) => host === (near ?? START)) ?? left[0])
			?.spot;
		if (!to) {
			const host =
				near === undefined ? (this.order.end?.block.id ?? START) : near;
			to = { id, was: true, n: count++ };
			this.put(host ?? START, [to, ...(this.after.get(host ?? START) ?? [])]);
		}
		if (there) this.lift(id, { id, was: true, n: count++ });
		const found = this.find((spot) => spot === to);
		if (found) this.settle(block, found);
	}

	/* ------------------------------- writing ------------------------------ */

	/**
	 * The document was changed otherwise: by writing, undo, or from elsewhere.
	 * Blocks that come back are put where they were.
	 */
	follow(now: readonly Block[]): Layout {
		if (!this.after.size) return Layout.of(now);
		const was = this.built ? this.built.blocks() : this.from;
		if (
			was.length === now.length &&
			was.every((block, i) => block.id === now[i].id)
		)
			return this.copy(now);
		const next = this.copy(was);
		const goes = this.leaving(was, now);
		for (const id of goes) next.lift(id, { id, was: true, n: count++ });
		let host = START;
		for (let i = 0; i < now.length; i++) {
			const { id } = now[i];
			if (next.order.get(id)) {
				host = id;
				continue;
			}
			const spots = next.after.get(host) ?? [];
			let at = spots.length - 1;
			while (at >= 0 && spots[at].id !== id) at--;
			let keeps = at;
			if (at >= 0) keeps = spots[at].was ? at : at + 1;
			else {
				// Behind all that is there, but before one that is about to come back.
				const later = new Set<string>();
				for (let k = i + 1; k < now.length && !next.order.get(now[k].id); k++)
					later.add(now[k].id);
				const until = later.size
					? spots.findIndex((spot) => later.has(spot.id))
					: -1;
				keeps = until < 0 ? spots.length : until;
				at = keeps - 1;
			}
			next.put(host, spots.slice(0, keeps));
			next.put(id, spots.slice(at + 1));
			next.order.insert(now[i], next.order.get(host) ?? null);
			host = id;
		}
		return new Layout(now, next.after);
	}

	/** Those that are gone, or are now elsewhere among the others. */
	private leaving(was: readonly Block[], now: readonly Block[]): Set<string> {
		const index = new Map(now.map(({ id }, i) => [id, i]));
		const goes = new Set(was.flatMap(({ id }) => (index.has(id) ? [] : [id])));
		const stay = () => was.filter(({ id }) => !goes.has(id));
		const moved = (some: readonly Block[]) =>
			movedPositions(Int32Array.from(some, ({ id }) => index.get(id) ?? -1));
		if (!moved(stay())) return goes;
		// Of two that changed places either can be the one that moved: the one
		// that has another place here did.
		const known = new Set(
			[...this.after.values()].flatMap((spots) => spots.map(({ id }) => id)),
		);
		const some = stay();
		const before = new Map(some.map(({ id }, i) => [id, some[i - 1]?.id]));
		const old = new Set(some.map(({ id }) => id));
		let last: string | undefined;
		const back: string[] = [];
		for (const { id } of now) {
			if (!old.has(id)) continue;
			if (known.has(id) && before.get(id) !== last) back.push(id);
			last = id;
		}
		for (const id of back) {
			goes.add(id);
			if (!moved(stay())) return goes;
		}
		// Not by these alone.
		for (const id of back) goes.delete(id);
		const others = stay();
		moved(others)?.forEach((each, i) => {
			if (each) goes.add(others[i].id);
		});
		return goes;
	}
}
