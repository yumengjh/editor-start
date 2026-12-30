import type { Annotation, Picking } from "../../annotate";
import { whenIdle } from "../../store/schedule";
import { retryableImport } from "../lazyImport";

/** What draws them: a chunk of its own, fetched when there are some. */
export type AnnotationLayer = typeof import("./layer");
const loadLayer: () => Promise<AnnotationLayer> = retryableImport(
	() => import("./layer"),
);

/** One of them, by a key that is its own among all owners. */
export interface OwnedAnnotation {
	key: string;
	annotation: Annotation;
}

export interface ShownAnnotations {
	layer: AnnotationLayer;
	all: readonly OwnedAnnotation[];
	picking: Picking | null;
}

/**
 * On whose card a changed block is: of several that have it, the one that is
 * worked on, else the first.
 */
export function ownersOf(shown: ShownAnnotations | null): Map<string, string> {
	const owners = new Map<string, string>();
	const all = shown?.all.filter(({ annotation }) => annotation.card) ?? [];
	for (const { key, annotation } of [
		...all.filter(({ annotation }) => annotation.current),
		...all,
	])
		for (const id of annotation.joins ?? [])
			if (!owners.has(id)) owners.set(id, key);
	return owners;
}

/** What plugins show at places in the text: the part in the first download. */
export class AnnotationHost {
	private readonly byOwner = new Map<string, readonly OwnedAnnotation[]>();
	private picking: Picking | null = null;
	private layer: AnnotationLayer | null = null;
	private loading = false;
	private shown: ShownAnnotations | null = null;
	private readonly listeners = new Set<() => void>();
	/** Where cards were dragged to, by their key. */
	readonly dragged = new Map<string, { x: number; y: number }>();

	getShown = (): ShownAnnotations | null => this.shown;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	set(owner: string, annotations: readonly Annotation[]) {
		if (!annotations.length && !this.byOwner.has(owner)) {
			// None yet, but it is there for some. What one types right after the
			// first one must not go into the text because its card is on its way.
			whenIdle(() => void this.load());
			return;
		}
		if (annotations.length)
			this.byOwner.set(
				owner,
				annotations.map((annotation) => ({
					key: `${owner}\u0000${annotation.id}`,
					annotation,
				})),
			);
		else this.byOwner.delete(owner);
		this.publish();
	}

	/** Whoever showed them is gone. */
	clear(owner: string) {
		if (this.byOwner.delete(owner)) this.publish();
	}

	pick(picking: Picking | null) {
		if (picking === this.picking) return;
		this.picking = picking;
		this.publish();
	}

	/** Something else needs the page: whoever asked for a place hears of it. */
	stopPicking() {
		this.picking?.onLeave();
	}

	private publish() {
		const all = [...this.byOwner.values()].flat();
		const some = all.length > 0 || this.picking !== null;
		if (some && !this.layer) return void this.load();
		if (!some && !this.shown) return;
		this.shown =
			some && this.layer
				? { layer: this.layer, all, picking: this.picking }
				: null;
		for (const listener of [...this.listeners]) listener();
	}

	private async load() {
		if (this.loading || this.layer) return;
		this.loading = true;
		try {
			this.layer = await loadLayer();
			this.publish();
		} catch (error) {
			console.error("[folio]", error);
		} finally {
			this.loading = false;
		}
	}
}
