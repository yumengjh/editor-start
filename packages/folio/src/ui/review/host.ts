import { newId } from "../../model/schema";
import type { Block, FocusPosition } from "../../model/types";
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
import type { EditorStore } from "../../store/store";
import { retryableImport } from "../lazyImport";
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

/** A picture in a block is longer than this; text that long is not. */
const LONG = 20_000;

/** A block without the files in it, for a record: those would be kept twice. */
function withoutFiles(block: Block | undefined): [Block | undefined, boolean] {
	if (!block) return [block, false];
	let cut = false;
	const copy = JSON.parse(
		JSON.stringify(block, (_, value) => {
			if (
				typeof value !== "string" ||
				value.length < LONG ||
				!value.startsWith("data:")
			)
				return value;
			cut = true;
			return "";
		}),
	);
	return [copy, cut];
}

/** What the block list draws of a review. */
export interface ShownReview {
	layer: ReviewLayer;
	session: ReviewSession;
	view: ReviewView;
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

	constructor(
		private readonly store: EditorStore,
		private readonly isReadOnly: () => boolean,
		private readonly settings: () => ReviewSettings | undefined,
		private readonly root: () => HTMLElement | null,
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
		const layer = await loadLayer();
		if (asked !== this.asked) return;
		const previous = options.temporary ? undefined : this.shown?.session;
		this.shown?.session.dispose(Boolean(previous));
		const { own = false } = this.settings() ?? {};
		const session: ReviewSession = new layer.ReviewSession(
			this.store,
			sets,
			{
				...options,
				onDecide: (decision) => {
					this.keep(decision);
					options.onDecide?.(decision);
				},
			},
			() => {
				if (this.shown?.session !== session) return;
				this.shown = { layer, session, view: session.view };
				this.publish();
			},
			(change) => this.glide(change, true),
			(run) => layer.whenStill(this.root, run),
			() => layer.inSight(this.root()),
			(run) => layer.whenScrolled(this.root(), run),
			own === true ? {} : own,
			previous,
		);
		this.shown = { layer, session, view: session.view };
		this.publish();
		if (!previous) session.begin();
	}

	close() {
		this.asked++;
		if (!this.shown) return;
		const { session } = this.shown;
		this.shown = null;
		session.dispose();
		this.publish();
	}

	getState(): ReviewState | null {
		if (!this.shown) return null;
		const { open, look, groups, index } = this.shown.view;
		return {
			open: open && groups.length > 0,
			look,
			count: groups.length,
			index,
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
	decide(accepted: boolean, which: string | "all" | null) {
		if (!this.isReadOnly())
			this.glide(
				() => this.shown?.session.decide(accepted, which),
				which === "all",
			);
	}

	/* ------------------------------- records ------------------------------ */

	private keep({ set, by, made, accepted, edited }: ReviewDecision) {
		const store = this.settings()?.records;
		if (!store) return;
		const failed = (error: unknown) => console.error("[folio]", error);
		const keyOf = (id: string) => `${set}\u0000${id}`;
		if (accepted === null) {
			const ids = made.flatMap(({ id }) => this.kept.get(keyOf(id)) ?? []);
			for (const { id } of made) this.kept.delete(keyOf(id));
			if (ids.length) store.remove(ids).catch(failed);
			return;
		}
		const at = Date.now();
		const records = made.map((change): ReviewRecord => {
			const [before, less] = withoutFiles(change.before);
			const [after, more] = withoutFiles(change.after);
			const id = newId();
			this.kept.set(keyOf(change.id), id);
			return {
				id,
				at,
				by,
				own: set === OWN || undefined,
				edited: edited?.includes(change.id) || undefined,
				accepted,
				change: { ...change, before, after },
				cut: less || more || undefined,
			};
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

const blocksOf = ({ change }: ReviewRecord) => {
	const block = change.before ?? change.after;
	return block ? [block.id] : [];
};
