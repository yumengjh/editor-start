import type { Block } from "../../model/types";
import type { Collection } from "../../storage/storage";

/**
 * A proposed change the user went into and has not decided on, one for each
 * block. It is in the document by then, so the document alone would say that
 * it was accepted: this says that it was not, to go on with it another time.
 */
export interface HeldChange {
	/** The block. */
	id: string;
	/** Those of one are decided on together. */
	group: string;
	/** What was proposed, by the ids. */
	from: Array<{ set: string; change: string }>;
	/** The block without it; null: there was none. */
	before: Block | null;
	/** What it came after, the nearest first. */
	place: Array<string | null>;
	/** The block as it was when the user went in; null: it was to go. */
	after: Block | null;
	/** Something was written in one of its group that is now of another. */
	edited?: true;
}

const object = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === "object";

/** What is stored can be of another version, or broken: that is left out. */
export const readHeld = (value: unknown): HeldChange | null =>
	object(value) &&
	typeof value.id === "string" &&
	typeof value.group === "string" &&
	Array.isArray(value.place) &&
	Array.isArray(value.from) &&
	value.from.length > 0 &&
	value.from.every(
		(each) =>
			object(each) &&
			typeof each.set === "string" &&
			typeof each.change === "string",
	) &&
	[value.before, value.after].every((block) => block === null || object(block))
		? (value as unknown as HeldChange)
		: null;

/**
 * They go only after the document was surely saved without them. One too many
 * does no harm, as it is compared with the document; one too few loses the
 * question.
 */
const GOES_MS = 3000;
/** Nobody asks about it any more. */
const LASTS_MS = 60 * 86_400_000;

/** Those of one document, in the storage of the editor. */
export class HeldChanges {
	private readonly known = new Map<string, string>();
	private readonly going = new Map<string, ReturnType<typeof setTimeout>>();
	private loading: Promise<void> | null = null;
	private last: readonly HeldChange[] | null = null;
	private ended = false;

	constructor(
		readonly doc: string,
		private readonly store: Collection<HeldChange>,
	) {}

	/** Nothing where the storage does not answer: the changes are shown all the same. */
	load(): Promise<void> {
		this.loading ??= this.store
			.all()
			.then((entries) => {
				const old = entries.filter(({ at }) => at < Date.now() - LASTS_MS);
				if (old.length) this.remove(old.map(({ key }) => key));
				for (const entry of entries)
					if (!old.includes(entry))
						this.known.set(entry.key, JSON.stringify(entry.value));
			})
			.catch((error) => console.error("[folio]", error));
		return this.loading;
	}

	/** Those not decided on, also of changes that are not shown yet. */
	get entries(): HeldChange[] {
		return [...this.known].flatMap(([id, text]) =>
			this.going.has(id) ? [] : [JSON.parse(text) as HeldChange],
		);
	}

	/** What there is now. `sets`: only of these it is known that the others are gone. */
	keep(all: readonly HeldChange[], sets: ReadonlySet<string>) {
		if (this.ended || all === this.last) return;
		this.last = all;
		const now = new Set<string>();
		const more: HeldChange[] = [];
		for (const each of all) {
			now.add(each.id);
			clearTimeout(this.going.get(each.id));
			this.going.delete(each.id);
			const text = JSON.stringify(each);
			if (this.known.get(each.id) === text) continue;
			this.known.set(each.id, text);
			more.push(each);
		}
		if (more.length)
			this.store
				.put(...more.map((value) => ({ key: value.id, value })))
				.catch((error) => console.error("[folio]", error));
		for (const [id, text] of this.known) {
			if (now.has(id) || this.going.has(id)) continue;
			const { from } = JSON.parse(text) as HeldChange;
			if (!from.every(({ set }) => sets.has(set))) continue;
			this.going.set(
				id,
				setTimeout(() => {
					this.going.delete(id);
					this.known.delete(id);
					this.remove([id]);
				}, GOES_MS),
			);
		}
	}

	private remove(ids: string[]) {
		this.store.remove(...ids).catch((error) => console.error("[folio]", error));
	}

	/** The editor goes. What it has is for the next time. */
	end() {
		this.ended = true;
	}
}
