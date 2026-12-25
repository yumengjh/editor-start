import type {
	ReviewAPI,
	ReviewLook,
	ReviewOptions,
	ReviewSet,
	ReviewState,
} from "../../review/types";
import type { EditorStore } from "../../store/store";
import { retryableImport } from "../lazyImport";
import type { ReviewSession, ReviewView } from "./session";

/** How changes are found and drawn: a chunk of its own, fetched when there are some. */
export type ReviewLayer = typeof import("./layer");
const loadLayer: () => Promise<ReviewLayer> = retryableImport(
	() => import("./layer"),
);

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

	constructor(
		private readonly store: EditorStore,
		private readonly isReadOnly: () => boolean,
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
		this.shown?.session.dispose();
		const session: ReviewSession = new layer.ReviewSession(
			this.store,
			sets,
			options,
			() => {
				if (this.shown?.session !== session) return;
				this.shown = { layer, session, view: session.view };
				this.publish();
			},
			previous,
		);
		this.shown = { layer, session, view: session.view };
		this.publish();
		if (!previous) session.begin();
	}

	close() {
		this.asked++;
		if (!this.shown) return;
		this.shown.session.dispose();
		this.shown = null;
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
		};
	}

	setOpen(open: boolean) {
		this.shown?.session.setOpen(open);
	}

	setLook(look: ReviewLook) {
		this.shown?.session.setLook(look);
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

	/** By the key of a group; null for the current one. */
	fitting(): number {
		return this.shown?.session.fitting() ?? 0;
	}

	decide(accepted: boolean, which: string | "all" | null) {
		if (!this.isReadOnly()) this.shown?.session.decide(accepted, which);
	}
}
