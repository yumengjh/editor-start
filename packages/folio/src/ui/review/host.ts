import type { FocusPosition } from "../../model/types";
import type { ReviewChange } from "../../review/changes";
import { makeRecord } from "../../review/record";
import {
	OWN,
	type ReviewAPI,
	type ReviewDecision,
	type ReviewLook,
	type ReviewOptions,
	type ReviewRecord,
	type ReviewSet,
	type ReviewSettings,
	type ReviewState,
} from "../../review/types";
import type { EditorStorage } from "../../storage/storage";
import type { EditorStore } from "../../store/store";
import { retryableImport } from "../lazyImport";
import type { Following } from "./following";
import type { HeldChanges } from "./held";
import type { ReviewSession, ReviewView } from "./session";

/** How changes are found and drawn: a chunk of its own, fetched when there are some. */
export type ReviewLayer = typeof import("./layer");
const loadLayer: () => Promise<ReviewLayer> = retryableImport(
	() => import("./layer"),
);

type RecordsPage = typeof import("./records");
const loadRecords: () => Promise<RecordsPage> = retryableImport(
	() => import("./records"),
);

/** What was decided so far, on a page over the editor. */
export interface ShownRecords {
	page: RecordsPage;
	records: ReviewRecord[];
	/** Only those about this block. */
	blockId?: string;
}

/** Said once, not beside every place. */
function withReason(set: ReviewSet): ReviewSet {
	const { why, changes } = set;
	const first = why ? changes.findIndex((change) => !change.why) : -1;
	if (first < 0) return set;
	return {
		...set,
		changes: changes.map((change, i) =>
			i === first ? { ...change, why } : change,
		),
	};
}

/** What the block list draws of a review. */
export interface ShownReview {
	layer: ReviewLayer;
	session: ReviewSession;
	view: ReviewView;
	/** Takes the user to what is new, while a source asks for that. */
	guide: Following | null;
}

/** `editor.review`: the light part, in the editor's first download. */
export class ReviewHost implements ReviewAPI {
	private shown: ShownReview | null = null;
	private readonly listeners = new Set<() => void>();
	/** Only what was asked for last is shown. */
	private asked = 0;
	private page: ShownRecords | null = null;
	/** The records of what was decided here, by the change: undone, they go. */
	private readonly kept = new Map<string, string>();
	/** The blocks there are records about. */
	private recorded: ReadonlySet<string> = new Set();
	/** Who shows changes, and how. */
	private readonly sources = new Map<string, ReviewOptions>();
	/** Whose a set is; also of one that is decided on, it may be taken back. */
	private readonly owners = new Map<string, string>();
	/** Given, but not drawn yet. */
	private readonly given = new Map<string, readonly ReviewSet[]>();
	private guide: Following | null = null;
	/** Sources that ask to be followed, and did not until then. */
	private anew = new Set<string>();
	/** Why, by the set. */
	private readonly reasons = new Map<string, string>();
	/** What the user went into and has not decided on, for the next time. */
	private held: HeldChanges | null = null;

	constructor(
		private readonly store: EditorStore,
		private readonly isReadOnly: () => boolean,
		private readonly settings: () => ReviewSettings | undefined,
		private readonly root: () => HTMLElement | null,
		/** Where that is kept, and of which document; null: it is not known. */
		private readonly place: () => {
			storage: EditorStorage;
			doc: string;
		} | null = () => null,
	) {}

	getShown = (): ShownReview | null => this.shown;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	private publish() {
		for (const listener of [...this.listeners]) listener();
	}

	async show(sets: readonly ReviewSet[], options: ReviewOptions = {}) {
		const asked = ++this.asked;
		const { source = "", temporary, follow = false, stay = false } = options;
		if (temporary) this.forget();
		if (follow && !this.sources.get(source)?.follow) this.anew.add(source);
		this.sources.set(source, options);
		this.given.set(source, sets);
		for (const { id, why } of sets) {
			this.owners.set(id, source);
			if (why) this.reasons.set(id, why);
		}
		const layer = await loadLayer();
		const kept = temporary ? null : this.holder(layer);
		await kept?.load();
		if (asked !== this.asked) return;
		const previous = temporary ? undefined : this.shown?.session;
		const all = this.together(previous);
		const { sources } = this;
		// Behind something temporary they wait as well.
		this.shown?.session.dispose(Boolean(previous), Boolean(this.held));
		const { own = false } = this.settings() ?? {};
		this.lead(layer, previous);
		if (follow) this.guide?.hold(stay);
		const session: ReviewSession = new layer.ReviewSession(
			this.store,
			all.map(withReason),
			{
				...options,
				bar: ![...sources.values()].some(({ bar }) => bar === false),
				busy: [...sources.values()].flatMap(({ busy = [] }) => busy),
				onDecide: (decision) => {
					this.keep(decision);
					const owner = this.owners.get(decision.set);
					for (const [name, { onDecide }] of [...sources])
						if (decision.set === OWN || name === owner) onDecide?.(decision);
				},
			},
			() => {
				if (this.shown?.session !== session) return;
				const { guide } = this;
				this.shown = { layer, session, view: session.view, guide };
				this.publish();
				guide?.update(session.stops);
				kept?.keep(session.held(), new Set(this.owners.keys()));
			},
			(change) => this.glide(change, true),
			(run) => layer.whenStill(this.root, run),
			() => layer.inSight(this.root()),
			(run) => layer.whenScrolled(this.root(), run),
			own === true ? {} : own,
			previous,
			this.guide ?? undefined,
			kept?.entries,
			// Before it is painted, but with what was decided drawn.
			(id, how) =>
				requestAnimationFrame(() => layer.bringPlace(this.root(), id, how)),
		);
		const { guide } = this;
		this.shown = { layer, session, view: session.view, guide };
		this.publish();
		guide?.update(session.stops);
		kept?.keep(session.held(), new Set(this.owners.keys()));
		// Who is taken along goes on from where they are.
		if (!previous && !stay && !follow) session.begin();
	}

	/** For this document; none where nobody says which one it is. */
	private holder(layer: ReviewLayer): HeldChanges | null {
		const place = this.place();
		if (!place) return null;
		const { storage, doc } = place;
		if (this.held?.doc !== doc) {
			this.held?.end();
			this.held = new layer.HeldChanges(
				doc,
				storage.collection("review/held", { doc, read: layer.readHeld }),
			);
		}
		return this.held;
	}

	/** Someone who takes the user along, for as long as a source wants that. */
	private lead(layer: ReviewLayer, previous?: ReviewSession) {
		const { anew } = this;
		this.anew = new Set();
		const wanted = [...this.sources.values()].some(({ follow }) => follow);
		if (!wanted || !previous) this.dismiss();
		if (!wanted) return;
		this.guide ??= new layer.Following(
			this.store,
			this.root,
			() => this.shown?.session,
			(set) => Boolean(this.sources.get(this.owners.get(set) ?? "")?.follow),
		);
		if (!anew.size) return;
		// Only what comes from now on; what others are followed to stays.
		const known = previous?.stops.filter(({ item }) =>
			anew.has(this.owners.get(item.set.id) ?? ""),
		);
		this.guide.begin(known ?? []);
	}

	private dismiss() {
		this.guide?.stop();
		this.guide = null;
	}

	/** Those just given, and what is left of the others. */
	private together(session?: ReviewSession): ReviewSet[] {
		const left = session?.left() ?? [];
		const all = [...this.sources.keys()].flatMap(
			(source) =>
				this.given.get(source) ??
				left.filter(({ id }) => this.owners.get(id) === source),
		);
		this.given.clear();
		return all;
	}

	private forget() {
		this.sources.clear();
		this.owners.clear();
		this.given.clear();
	}

	/**
	 * The editor goes. Unlike with `close`, what the user wrote in and has not
	 * decided on waits for them, where it can be kept.
	 */
	end() {
		const { held, shown } = this;
		held?.end();
		if (held && shown && !shown.view.temporary) {
			this.asked++;
			this.dismiss();
			this.shown = null;
			shown.session.dispose(false, true);
			this.forget();
			this.publish();
		} else this.close();
		this.held = null;
	}

	close(source?: string) {
		if (source !== undefined) {
			if (!this.sources.has(source)) return;
			if (this.sources.size > 1) {
				const { onDecide: _, ...options } = this.sources.get(source) ?? {};
				void this.show([], {
					...options,
					open: undefined,
					busy: undefined,
					source,
				}).then(() => {
					if (!this.given.has(source)) this.sources.delete(source);
				});
				return;
			}
		}
		this.asked++;
		const session = this.shown?.session;
		this.dismiss();
		this.shown = null;
		// What the user wrote in is told to whom it was from.
		session?.dispose();
		this.forget();
		if (!session) return;
		this.publish();
	}

	getState(): ReviewState | null {
		if (!this.shown) return null;
		const { open, look, groups, index, count, place } = this.shown.view;
		return {
			open: open && groups.length > 0,
			look,
			count,
			index: place,
			conflict: Boolean(groups[index]?.conflict),
			decided: this.shown.view.steps.length,
		};
	}

	/** Let what is drawn move to where a change puts it. */
	private glide(change: () => void, slow = false) {
		const root = this.root();
		if (this.shown && root) this.shown.layer.glide(root, change, slow);
		else change();
	}

	setOpen(open: boolean) {
		this.glide(() => this.shown?.session.setOpen(open));
	}

	/** What the switch offers: just writing, the changes in the text, or all of them accepted. */
	see(what: "edit" | "diff" | "after") {
		const root = this.root();
		if (!this.shown || !root) return;
		const { layer, session, view } = this.shown;
		const { activeElement } = document;
		// To read it all; what is being written would stay as it is.
		if (what === "after" && activeElement instanceof HTMLElement)
			activeElement.blur();
		const change = () => {
			if (what === "edit") session.setOpen(false);
			else if (view.open) session.setLook(what);
			else {
				session.setOpen(true);
				if (what === "after") session.setLook(what);
			}
		};
		this.glide(() => layer.keepPlace(root, change));
	}

	setLook(look: ReviewLook) {
		this.shown?.session.setLook(look);
	}

	/** Out of the text of a change, and back to the change: it is not decided on. */
	stopWriting() {
		const { activeElement } = document;
		if (activeElement instanceof HTMLElement) activeElement.blur();
		this.store.clearSelection();
		this.store.setActive(null);
		// What nothing was written in is only proposed again by then.
		setTimeout(() => this.getShown()?.session.rest());
	}

	leave() {
		if (this.shown?.view.open && this.shown.view.look !== "diff")
			this.setLook("diff");
		else if (this.shown?.view.temporary) this.close();
		else this.setOpen(false);
	}

	next() {
		this.shown?.session.step(1);
	}

	previous() {
		this.shown?.session.step(-1);
	}

	goTo(blockId: string, scroll = false) {
		const { session, view } = this.shown ?? {};
		for (const { key, items } of view?.groups ?? []) {
			const item = items.find(({ change }) => blockOf(change) === blockId);
			if (!item) continue;
			session?.goTo(key, scroll, { key: item.key, leaves: false });
			return true;
		}
		return false;
	}

	accept(all = false) {
		this.decide(true, all ? "all" : null);
	}

	reject(all = false) {
		this.decide(false, all ? "all" : null);
	}

	takeBack(which: number | { id: number } = 1) {
		if (!this.isReadOnly())
			this.glide(() => this.shown?.session.takeBack(which), which !== 1);
	}

	/** Go on writing in what is proposed. */
	take(group: string, blockId: string, position?: FocusPosition | null) {
		if (!this.isReadOnly()) this.shown?.session.take(group, blockId, position);
	}

	/** How many accepting all would take. */
	fitting(): { count: number; left: number } {
		return this.shown?.session.fitting() ?? { count: 0, left: 0 };
	}

	/** By the key of a group; null for the current one. */
	decide(accepted: boolean, which: string | "all" | readonly string[] | null) {
		if (!this.isReadOnly())
			this.glide(
				() => this.shown?.session.decide(accepted, which),
				which === "all",
			);
	}

	/* ------------------------------- records ------------------------------ */

	private keep({ set, by, made, accepted, edited, found }: ReviewDecision) {
		const store = this.settings()?.records;
		if (!store || found) return;
		const failed = (error: unknown) => console.error("[folio]", error);
		const keyOf = (id: string) => `${set}\u0000${id}`;
		if (accepted === null) {
			const ids = made.flatMap(({ id }) => this.kept.get(keyOf(id)) ?? []);
			for (const { id } of made) this.kept.delete(keyOf(id));
			if (ids.length) store.remove(ids).catch(failed);
			return;
		}
		const at = Date.now();
		const records = made.map((change) => {
			const why = change.why ?? this.reasons.get(set);
			const record = makeRecord(why ? { ...change, why } : change, {
				at,
				by,
				own: set === OWN || undefined,
				edited: edited?.includes(change.id) || undefined,
				accepted,
			});
			this.kept.set(keyOf(change.id), record.id);
			return record;
		});
		this.recorded = new Set([...this.recorded, ...records.flatMap(blocksOf)]);
		store.add(records).catch(failed);
	}

	/** Read which blocks there are records about, for their menu. */
	async readRecords() {
		const found = await this.settings()?.records?.list();
		if (found) this.recorded = new Set(found.flatMap(blocksOf));
	}

	hasRecords = (blockId: string) =>
		Boolean(this.settings()?.records) && this.recorded.has(blockId);

	getPage = (): ShownRecords | null => this.page;

	async openRecords(blockId?: string) {
		const store = this.settings()?.records;
		if (!store || this.page) return;
		const [page, found] = await Promise.all([loadRecords(), store.list()]);
		if (this.page) return;
		const records = found
			.filter((record) => !blockId || blocksOf(record).includes(blockId))
			.sort((a, b) => b.at - a.at);
		this.page = { page, records, blockId };
		this.publish();
		store.onOpen?.(() => this.closeRecords());
	}

	closeRecords() {
		if (!this.page) return;
		this.page = null;
		this.publish();
		this.settings()?.records?.onClose?.();
	}
}

const blockOf = ({ before, after }: ReviewChange) => (before ?? after)?.id;

const blocksOf = ({ change }: ReviewRecord) => {
	const block = change.before ?? change.after;
	return block ? [block.id] : [];
};
