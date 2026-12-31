import type { Cover, FloatPlace, OpenCover, Point } from "../../cover";
import type { PageWords } from "../../layout/follow";
import { pageWords } from "../../layout/words";
import type { CoverOptions, FolioAPI } from "../../options";
import type { EditorStore } from "../../store/store";
import { floatPlace } from "../floats";
import { SCROLLER_SELECTOR } from "../virtual/blockGeometry";
import type { Magnifier } from "./magnifier";

export class OpenedCover implements OpenCover {
	/** While its element is on the page. */
	magnifier: Magnifier | null = null;

	constructor(
		readonly id: number,
		readonly cover: Cover,
		readonly editor: FolioAPI,
		private readonly host: CoverHost,
	) {}

	get text(): HTMLElement {
		const list = this.host.root()?.querySelector<HTMLElement>(".fo-blocks");
		if (!list) throw new Error("Folio: the cover is closed");
		return list;
	}

	get scroller(): HTMLElement {
		return this.text.closest<HTMLElement>(SCROLLER_SELECTOR) ?? this.text;
	}

	floatAt(y: number): FloatPlace {
		return floatPlace(this.host.store, this.text, y);
	}

	words({ index, line }: FloatPlace): PageWords {
		const { text } = this;
		const { blocks } = this.host.store.state;
		// The nearest one that is on the page, for a long document has only some.
		let row: Element | null = null;
		let isAfter = false;
		for (let off = 0; !row && off < 200; off++) {
			const find = (at: number) =>
				blocks[at] &&
				text.querySelector(`[data-block-id="${CSS.escape(blocks[at].id)}"]`);
			row = find(index + off) || null;
			if (row) break;
			row = find(index - 1 - off) || null;
			isAfter = row !== null;
		}
		return pageWords({ root: text, at: row ?? text, isAfter, top: line, text });
	}

	get zoom(): number {
		return this.magnifier?.zoom ?? 1;
	}
	magnify(zoom: number, at?: Point) {
		this.magnifier?.magnify(zoom, at);
	}
	scrollBy(x: number, y: number): boolean {
		return this.magnifier?.scrollBy(x, y) ?? false;
	}

	close() {
		this.host.close(this);
	}
}

export interface ShownCover {
	opened: OpenedCover;
	/** The text is there again; the bar is on its way out. */
	leaving: boolean;
}

interface Around {
	/** The text can be covered: it is written in, in a mode that is offered. */
	able(): boolean;
	options(): CoverOptions | undefined;
	/** Put away what else is open. */
	alone(): void;
}

/** Which plugin has the page. */
export class CoverHost {
	private shown: ShownCover | null = null;
	private count = 0;
	private readonly listeners = new Set<() => void>();

	constructor(
		readonly store: EditorStore,
		readonly root: () => HTMLElement | null,
		private readonly around: Around,
	) {}

	getShown = (): ShownCover | null => this.shown;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getOpened = (): OpenedCover | null =>
		this.shown && !this.shown.leaving ? this.shown.opened : null;

	getName(): string | null {
		return this.getOpened()?.cover.name ?? null;
	}

	open(cover: Cover, editor: FolioAPI): OpenCover | null {
		const before = this.getOpened();
		if (before?.cover === cover) return before;
		if (!this.around.able()) return null;
		if (before) this.close(before);
		const { store } = this;
		this.around.alone();
		store.setMode("wysiwyg");
		store.setSlash(null);
		store.clearSelection();
		// The caret goes, and with it the keyboard and what floats at it.
		const active = document.activeElement;
		if (active instanceof HTMLElement && this.root()?.contains(active))
			active.blur();
		store.covered = true;
		const opened = new OpenedCover(++this.count, cover, editor, this);
		this.publish({ opened, leaving: false });
		this.around.options()?.onOpen?.(() => this.back(opened));
		return opened;
	}

	close(which = this.getOpened()) {
		if (!which || which !== this.getOpened()) return;
		this.store.covered = false;
		this.publish(which.cover.bar ? { opened: which, leaving: true } : null);
		which.cover.onClose?.();
		this.around.options()?.onClose?.();
	}

	/** The bar is out of sight. */
	gone(which: OpenedCover) {
		if (this.shown?.opened === which && this.shown.leaving) this.publish(null);
	}

	/** Escape, or the button of a phone: what is open in it goes first. */
	back(which = this.getOpened()): boolean {
		if (!which || which !== this.getOpened()) return true;
		if (which.cover.back?.()) return false;
		this.close(which);
		return true;
	}

	/** At once: that of a plugin that goes, or of an editor that does. */
	drop(plugin?: string) {
		const { shown } = this;
		if (!shown) return;
		const { name } = shown.opened.cover;
		if (
			plugin !== undefined &&
			name !== plugin &&
			!name.startsWith(`${plugin}:`)
		)
			return;
		this.close(shown.opened);
		this.gone(shown.opened);
	}

	private publish(shown: ShownCover | null) {
		this.shown = shown;
		for (const listener of [...this.listeners]) listener();
		// Buttons that show whether it is open look again.
		this.store.refresh();
	}
}
