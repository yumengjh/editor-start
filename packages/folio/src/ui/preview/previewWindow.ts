import {
	type HtmlSection,
	sectionOfBlock,
	topLevelElements,
} from "../../markdown/sections";
import type { Block } from "../../model/types";
import { AnchorTracker, type ScrollModel } from "../virtual/anchoring";
import type { FenwickHeights } from "../virtual/fenwick";
import type { IndexRange } from "../virtual/types";
import { computeRange, sameRange } from "../virtual/windowing";
import type { SectionHeights } from "./heights";
import type { ScrollPort } from "./scrollPort";

/** Room left above a heading the outline jumps to, px. */
const JUMP_GAP = 8;
/** Commit / align rounds one `sync` may take before it gives up for this frame. */
const MAX_ROUNDS = 8;

/** What is rendered right now (updated after each commit). */
export interface WindowModel {
	blocks: readonly Block[];
	sections: readonly HtmlSection[];
	starts: readonly number[];
	heights: FenwickHeights;
	keyIndex: ReadonlyMap<string, number>;
	/** The range of sections the last render mounted (pins aside). */
	rendered: IndexRange;
}

/**
 * The owner of the DOM. The windowing asks for changes through `setRange`,
 * `setPin`, `refresh` and `relayout`; they take effect at the next `commit`,
 * which the windowing calls itself, within the same `sync`.
 */
export interface WindowHost {
	read(): WindowModel;
	indexOfBlock(id: string): number;
	setRange(range: IndexRange): void;
	/** Keep a section mounted while a jump settles (null to release). */
	setPin(key: string | null): void;
	/** Rebuild the height index: the estimate correction moved. */
	refresh(): void;
	/** The preview's width changed. */
	relayout(): void;
	/** Apply the requested changes to the DOM now; returns whether anything changed. */
	commit(): boolean;
}

/** Height rendered beyond the viewport, in viewport heights. */
export interface Overscan {
	before: number;
	after: number;
}

/**
 * The preview's windowing: which sections to mount for the scroll position,
 * measured heights, scroll anchoring and jumps, modelled on the editor's
 * virtual list (ui/virtual/VirtualList.tsx) but over plain block elements so
 * the preview's CSS applies to its content unchanged. No framework: the host
 * (sectionedView.ts) renders, synchronously, inside `sync`.
 *
 * Measurements of the mounted sections are taken right after each commit and
 * in ResizeObserver callbacks, both before the browser paints, and the scroll
 * position is corrected in the same step: content above the viewport that
 * turns out taller or shorter than estimated never moves what is on screen.
 */
export class PreviewWindow {
	private readonly tracker = new AnchorTracker();
	private readonly elements = new Map<string, HTMLElement>();
	private readonly keys = new WeakMap<Element, string>();
	/** For each block of a section, which of its elements that is in. */
	private readonly elementsOf = new WeakMap<HtmlSection, number[]>();
	private readonly observer: ResizeObserver;
	private readonly unlisten: () => void;
	private syncing = false;
	private again = false;
	/** Height rendered beyond the viewport, in viewport heights. */
	overscan: Overscan = { before: 1, after: 2 };
	private range: IndexRange | undefined;
	private frame: number | undefined;
	private needsRefresh = false;
	private lastScrollTop: number | undefined;
	private width: number;
	private jump: { id: string; key: string | null } | undefined;
	/**
	 * The rendered element at the viewport top and where it was on screen.
	 * Sections are tall, so keeping the section in place is not enough when
	 * something inside it above the viewport changes size (an image loads):
	 * this element is kept in place too.
	 */
	private onScreen: {
		element: Element;
		section: HTMLElement;
		top: number;
		scrollTop: number;
	} | null = null;

	constructor(
		private readonly view: Window,
		private readonly port: ScrollPort,
		private readonly article: HTMLElement,
		private readonly heights: SectionHeights,
		private readonly host: WindowHost,
	) {
		this.width = article.clientWidth;
		this.observer = new ResizeObserver((entries) => this.resized(entries));
		this.observer.observe(article);
		this.unlisten = port.listen(this.onScroll, () => this.sync());
	}

	disconnect(): void {
		if (this.frame !== undefined) this.view.cancelAnimationFrame(this.frame);
		this.frame = undefined;
		this.observer.disconnect();
		this.unlisten();
	}

	/** A section element mounted (or unmounted, with null). */
	attach(key: string, element: HTMLElement | null): void {
		const previous = this.elements.get(key);
		if (previous && previous !== element) {
			this.observer.unobserve(previous);
			this.keys.delete(previous);
			this.elements.delete(key);
		}
		if (element) this.observe(key, element);
	}

	private observe(key: string, element: HTMLElement): void {
		this.elements.set(key, element);
		this.keys.set(element, key);
		this.observer.observe(element, { box: "border-box" });
	}

	/** Bring a block's rendering to the top of the viewport. */
	scrollToBlock(id: string): void {
		this.jump = { id, key: null };
		this.sync();
	}

	/**
	 * Take the user's scroll into account at once, against the heights the
	 * viewport shows right now: a commit or measurement before the next frame
	 * is then corrected relative to what the user saw.
	 */
	private readonly onScroll = (): void => {
		const model = this.host.read();
		const scrollModel = this.scrollModel(model);
		const { top: userTop, listTop, portTop, height } = this.viewport();
		// Something above may have grown since the last frame (a picture has
		// loaded). Its ResizeObserver runs after this event, when the element
		// on screen would be remembered where it was pushed to.
		let top = userTop;
		if (!this.jump) {
			this.measureMounted(model, true);
			top = this.keepOnScreen(userTop, userTop, listTop, portTop, scrollModel);
		}
		this.readUserScroll(top, listTop, height, scrollModel);
		this.recordPin(model, top, portTop, height);
		this.lastScrollTop = top;
		this.schedule();
	};

	/** Remember the first rendered element at or below the viewport top. */
	private recordPin(
		model: WindowModel,
		scrollTop: number,
		portTop: number,
		height: number,
	): void {
		this.onScreen = null;
		let section: HTMLElement | null = null;
		let first = Number.POSITIVE_INFINITY;
		for (const [key, element] of this.elements) {
			const index = model.keyIndex.get(key) ?? -1;
			if (index < 0 || index >= first) continue;
			const rect = element.getBoundingClientRect();
			if (rect.bottom <= portTop || rect.top >= portTop + height) continue;
			section = element;
			first = index;
		}
		if (!section) return;
		// First child whose bottom is below the viewport top (binary search).
		const children = section.children;
		let low = 0;
		let high = children.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (children[mid].getBoundingClientRect().bottom <= portTop)
				low = mid + 1;
			else high = mid;
		}
		const element = children[low] ?? section;
		this.onScreen = {
			element,
			section,
			top: element.getBoundingClientRect().top,
			scrollTop,
		};
	}

	/**
	 * Move the viewport by however far the remembered element moved on screen
	 * for reasons other than scrolling: `userTop` is the scroll position
	 * before this pass's corrections, `scrollTop` the one after. Returns the
	 * new scroll position.
	 */
	private keepOnScreen(
		userTop: number,
		scrollTop: number,
		listTop: number,
		portTop: number,
		model: ScrollModel,
	): number {
		const pinned = this.onScreen;
		if (!pinned?.element.isConnected) return scrollTop;
		// Where scrolling alone (not our own corrections) would have put it.
		const expected = pinned.top - (userTop - pinned.scrollTop);
		const delta = pinned.element.getBoundingClientRect().top - expected;
		if (Math.abs(delta) < 1) return scrollTop;
		this.port.scrollTo(scrollTop + delta);
		const actual = this.port.scrollTop();
		const key = this.keys.get(pinned.section);
		// The tracker anchors that section where it now is.
		if (key !== undefined)
			this.tracker.finishScroll(
				key,
				actual,
				listTop,
				model,
				portTop - pinned.section.getBoundingClientRect().top,
			);
		return actual;
	}

	private schedule(): void {
		this.frame ??= this.view.requestAnimationFrame(() => {
			this.frame = undefined;
			if (this.needsRefresh && !this.jump) {
				this.needsRefresh = false;
				this.host.refresh();
			}
			this.sync();
		});
	}

	private resized(entries: ResizeObserverEntry[]): void {
		const model = this.host.read();
		let changed = false;
		for (const entry of entries) {
			if (entry.target === this.article) {
				const width = this.article.clientWidth;
				if (width !== this.width) {
					this.width = width;
					this.host.relayout();
					this.sync();
					return;
				}
				continue;
			}
			const key = this.keys.get(entry.target);
			if (key === undefined || this.elements.get(key) !== entry.target)
				continue;
			const index = model.keyIndex.get(key);
			if (index === undefined) continue;
			const height =
				entry.borderBoxSize?.[0]?.blockSize ??
				entry.target.getBoundingClientRect().height;
			if (this.heights.measure(model.sections[index], height)) {
				model.heights.set(index, height);
				changed = true;
			}
		}
		// Correct the scroll position now, before this frame is painted.
		if (changed) this.sync();
	}

	/**
	 * Measure mounted sections the heights do not know yet (new or changed), or
	 * all of them.
	 */
	private measureMounted(model: WindowModel, all = false): void {
		for (const [key, element] of this.elements) {
			const index = model.keyIndex.get(key);
			if (index === undefined) continue;
			const section = model.sections[index];
			if (!all && this.heights.isMeasured(section)) continue;
			const height = element.getBoundingClientRect().height;
			if (this.heights.measure(section, height))
				model.heights.set(index, height);
		}
	}

	private viewport() {
		const port = this.port;
		const top = port.scrollTop();
		const portTop = port.viewTop();
		const first = this.article.firstElementChild ?? this.article;
		const listTop = top + first.getBoundingClientRect().top - portTop;
		return { top, listTop, portTop, height: port.viewHeight() };
	}

	private scrollModel(model: WindowModel): ScrollModel {
		return {
			heights: model.heights,
			keyOf: (index) => model.sections[index].key,
			indexOfKey: (key) => model.keyIndex.get(String(key)) ?? -1,
		};
	}

	private cancelJump(): void {
		if (!this.jump) return;
		this.jump = undefined;
		this.host.setPin(null);
	}

	/** Index of a block in the rendered document (the store may be ahead of it). */
	private blockIndex(model: WindowModel, id: string): number {
		const index = this.host.indexOfBlock(id);
		if (model.blocks[index]?.id === id) return index;
		return model.blocks.findIndex((block) => block.id === id);
	}

	/** Offset of block `blockIndex`'s element from the top of its section. */
	private offsetInside(
		model: WindowModel,
		index: number,
		blockIndex: number,
	): number {
		const section = model.sections[index];
		const local = blockIndex - model.starts[index];
		const element = this.elements.get(section.key);
		if (element) {
			const at = this.elementOf(section)[local];
			const child = at >= 0 ? element.children[at] : undefined;
			if (child)
				return (
					child.getBoundingClientRect().top -
					element.getBoundingClientRect().top
				);
		}
		return this.heights.offsetInside(section, local);
	}

	private elementOf(section: HtmlSection): number[] {
		let elements = this.elementsOf.get(section);
		if (!elements) {
			elements = topLevelElements(section.blocks);
			this.elementsOf.set(section, elements);
		}
		return elements;
	}

	/**
	 * The block so many px below the top of what can be read, and how far into
	 * it that is, 0 to 1. Asked for on every frame while somebody scrolls: it
	 * looks at one section only, never at the whole document.
	 */
	blockAt(below: number): { id: string; part: number } | null {
		const model = this.host.read();
		const { top, listTop, portTop } = this.viewport();
		const room = this.port.room().top;
		const offset = top + room + below - listTop;
		const index = model.heights.indexAtOffset(offset);
		const section = model.sections[index];
		if (!section?.blocks.length) return null;
		const element = this.elements.get(section.key);
		const found =
			(element && this.drawnAt(section, element, portTop + room + below)) ??
			this.heights.blockInside(
				section,
				Math.max(0, offset - model.heights.offsetOf(index)),
			);
		return { id: section.blocks[found.local].id, part: found.part };
	}

	/** The same where the section is on the page; `y` in the window. */
	private drawnAt(
		section: HtmlSection,
		element: HTMLElement,
		y: number,
	): { local: number; part: number } | null {
		const { children } = element;
		// The last one that begins above it.
		let low = 0;
		let high = children.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (children[mid].getBoundingClientRect().top <= y) low = mid + 1;
			else high = mid;
		}
		const at = Math.max(0, low - 1);
		const elements = this.elementOf(section);
		const first = elements.indexOf(at);
		if (first < 0) return null;
		// A list is one element with a block for each item: there it goes by share.
		const count = elements.lastIndexOf(at) - first + 1;
		const from = children[at].getBoundingClientRect().top;
		const to =
			children[at + 1]?.getBoundingClientRect().top ??
			element.getBoundingClientRect().bottom;
		const share = Math.min(1, Math.max(0, (y - from) / Math.max(1, to - from)));
		const step = Math.min(count - 1, Math.floor(share * count));
		return { local: first + step, part: share * count - step };
	}

	private readUserScroll(
		top: number,
		listTop: number,
		height: number,
		model: ScrollModel,
	): void {
		const moved =
			this.lastScrollTop !== undefined &&
			Math.abs(top - this.lastScrollTop) >= 0.5;
		if (moved) this.cancelJump();
		const viewTop = top - listTop;
		if (viewTop < model.heights.totalHeight() && viewTop + height > 0)
			this.tracker.observe(top, listTop, model);
		else if (moved) this.tracker.reset();
	}

	/**
	 * Re-align after a change, a measurement or a scroll: commit what the
	 * host has pending, align, and repeat while aligning asks for more (a
	 * new range mounts sections that are then measured), all before the
	 * browser paints. Re-entrant calls are folded into the running one.
	 */
	sync(): void {
		if (this.syncing) {
			this.again = true;
			return;
		}
		this.syncing = true;
		try {
			for (let round = 0; round < MAX_ROUNDS; round++) {
				const committed = this.host.commit();
				if (round > 0 && !committed && !this.again) break;
				this.again = false;
				this.align();
			}
		} finally {
			this.syncing = false;
		}
	}

	private align(): void {
		const model = this.host.read();
		const scrollModel = this.scrollModel(model);
		this.measureMounted(model);
		const { top, listTop, portTop, height } = this.viewport();
		let target = -1;
		const jump = this.jump;
		if (jump) {
			const blockIndex = this.blockIndex(model, jump.id);
			target = blockIndex < 0 ? -1 : sectionOfBlock(model.starts, blockIndex);
			if (target < 0) this.cancelJump();
			else {
				const key = model.sections[target].key;
				if (jump.key !== key) {
					jump.key = key;
					this.host.setPin(key);
				}
				const inside = this.offsetInside(model, target, blockIndex);
				// Keep aligning as sections mount and turn out taller or shorter.
				this.tracker.scrollTo(target, "start", scrollModel, {
					top: this.port.room().top + JUMP_GAP - inside,
					bottom: 0,
				});
			}
		}
		let actual = top;
		const viewTop = top - listTop;
		if (
			this.tracker.current ||
			this.tracker.scrolling ||
			(viewTop < model.heights.totalHeight() && viewTop + height > 0)
		) {
			this.tracker.sync(top, listTop, height, scrollModel, (next) => {
				this.port.scrollTo(next);
				actual = this.port.scrollTop();
				return actual;
			});
		}
		if (!this.jump)
			actual = this.keepOnScreen(top, actual, listTop, portTop, scrollModel);
		const next = computeRange({
			heights: model.heights,
			viewTop: actual - listTop,
			viewHeight: height,
			overscanBefore: height * this.overscan.before,
			overscanAfter: height * this.overscan.after,
			previous: this.range,
		});
		const jumped = target >= 0 && this.jump ? model.sections[target].key : null;
		const element = jumped === null ? undefined : this.elements.get(jumped);
		if (!this.range || !sameRange(next, this.range)) {
			this.range = next;
			this.host.setRange(next);
		} else if (jumped !== null && element && sameRange(next, model.rendered)) {
			// Settled: the target stays anchored through late height changes
			// until the user scrolls.
			this.jump = undefined;
			this.host.setPin(null);
			this.tracker.finishScroll(
				jumped,
				actual,
				listTop,
				scrollModel,
				portTop - element.getBoundingClientRect().top,
			);
		}
		this.lastScrollTop = actual;
		this.recordPin(model, actual, portTop, height);
		if (this.heights.stale) {
			this.needsRefresh = true;
			this.schedule();
		}
	}
}
