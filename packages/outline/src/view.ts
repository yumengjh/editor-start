import { Dashes } from "./dashes";
import { Drawer } from "./drawer";
import type { Editor, Headings } from "./editor";
import { DASHES, type Fit, fit, LIST, PANEL } from "./fit";
import { goTo } from "./go";
import { button, el, ICONS, isCalm, relabel } from "./icons";
import { HeadingList } from "./list";
import { type OutlinePage, Pages, type Part, partOf } from "./pages";
import { type PrefsSource, readPrefs } from "./prefs";
import { parentsOf, rowsOf } from "./rows";

export const NAME = "outline";
/** Its buttons; only one of them is there at a time. */
export const ITEMS = ["toc", "toc-end"] as const;

const matches = (query: string) => window.matchMedia(query).matches;
/** A narrow window, or a phone, also on its side. */
export const isNarrow = () =>
	matches("(max-width: 720px)") ||
	(matches("(pointer: coarse)") &&
		Math.min(window.screen.width, window.screen.height) <= 480);

/** As in the styles: back into its button. */
const LEAVES_MS = 240;

export interface ViewOptions {
	pages: readonly OutlinePage[];
	prefs: PrefsSource;
	/** Which headings are folded, in every list of them. */
	folded: Set<string>;
	onDrawer(close: (() => void) | null): void;
	onButton(state: ButtonState): void;
}

export interface ButtonState {
	/**
	 * The pages of the host beside the text, where there is room for them; the
	 * list beside the text, for a host without any; or else the drawer.
	 */
	kind: "panel" | "list" | "drawer";
	open: boolean;
}

interface Panel {
	element: HTMLElement;
	pages: Pages;
}

/** What one editor has of it: the list or the dashes, the pages at the left, the drawer. */
export class View {
	private readonly beside = el("div", "yol");
	private readonly list: HeadingList;
	private readonly foldAll: FoldAll;
	private readonly dashes: Dashes;
	private outline: Headings = { headings: [], current: null };
	private state = { width: 0, cards: false };
	private fit: Fit | null = null;
	private high = 0;
	private span = { top: 16, bottom: 16 };
	private panel: Panel | null = null;
	private drawer: { drawer: Drawer; pages: Pages; list?: HeadingList } | null =
		null;
	/** The button in the drawer that folds all. */
	private inDrawer: FoldAll | null = null;
	private readonly offs: (() => void)[] = [];
	/** Nothing of it was seen yet: it is there, and does not come. */
	private fresh = true;

	constructor(
		private readonly editor: Editor,
		private readonly root: HTMLElement,
		private readonly options: ViewOptions,
	) {
		const { t } = editor;
		this.list = new HeadingList(t, this.go, this.fold);
		this.foldAll = new FoldAll(t, this.foldThem);
		this.dashes = new Dashes(
			editor,
			this.go,
			() => this.set({ outline: "list" }),
			() => this.span,
		);
		const nav = el("nav", "yol-list");
		nav.setAttribute("aria-label", t("toc.title"));
		const head = el("div", "yol-head");
		const title = document.createElement("strong");
		title.textContent = t("toc.title");
		head.append(
			title,
			button("fo-icon-btn", ICONS.away, t("toc.away"), () => {
				this.dashes.leave();
				this.set({ outline: "dashes" });
			}),
			this.foldAll.element,
		);
		nav.append(head, this.list.element);
		this.beside.append(nav, this.dashes.rail, this.dashes.card);
	}

	start() {
		const { editor, root, offs, options } = this;
		this.beside.dataset.still = "";
		root.append(this.beside);
		offs.push(
			editor.subscribeOutline((outline) => {
				const some = this.outline.headings.length > 1;
				this.outline = outline;
				if (!this.fit) return;
				if (outline.headings.length > 1 === some) this.draw();
				else this.arrange();
			}),
			editor.subscribeRoom((state) => {
				this.state = state;
				if (this.fit) this.arrange();
			}),
		);
		this.arrange();
		const stage = root.querySelector(".fo-stage");
		const sized = new ResizeObserver(() => this.arrange());
		if (stage) sized.observe(stage);
		// Another view scrolls in an element of its own, and some have no room.
		const seen = new MutationObserver(() => this.arrange());
		seen.observe(root, { attributeFilter: ["data-mode", "data-layout"] });
		const off = options.prefs.subscribe?.(() => this.arrange());
		offs.push(
			() => sized.disconnect(),
			() => seen.disconnect(),
			() => off?.(),
		);
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				this.fresh = false;
				delete this.beside.dataset.still;
			}),
		);
	}

	stop() {
		for (const off of this.offs.splice(0)) off();
		this.dashes.stop();
		this.panel?.pages.destroy();
		this.panel?.element.remove();
		void this.drawer?.drawer.close();
		this.beside.remove();
	}

	/** What its button is for now, and whether that is open. */
	get button(): ButtonState {
		const kind = this.fit?.button ?? "drawer";
		const open = {
			panel: this.panel !== null,
			list: this.fit?.beside === "list",
			drawer: this.drawer !== null,
		}[kind];
		return { kind, open };
	}

	toggle(from?: HTMLElement | null) {
		const { kind, open } = this.button;
		if (kind === "panel") this.set({ pages: !open }, from);
		else if (kind === "list") this.set({ outline: open ? "dashes" : "list" });
		else if (this.drawer) void this.drawer.drawer.close();
		else this.openDrawer(this.prefs.page);
	}

	show(key: string, from?: HTMLElement | null) {
		const { kind } = this.button;
		if (this.drawer) this.drawer.pages.show(key);
		else if (kind === "panel" && key !== NAME) {
			this.set({ pages: true }, from);
			this.panel?.pages.show(key);
		} else if (key === NAME && this.fit?.canList) this.set({ outline: "list" });
		else if (kind === "drawer") this.openDrawer(key);
	}

	/** After something was chosen in the settings. */
	update() {
		this.arrange();
	}

	/** The drawer; what is beside the text stays. */
	close() {
		if (this.drawer) return this.drawer.drawer.close();
		return Promise.resolve();
	}

	private get prefs() {
		return readPrefs(this.options.prefs);
	}

	private set(
		patch: Parameters<PrefsSource["set"]>[0],
		from?: HTMLElement | null,
	) {
		this.options.prefs.set(patch);
		this.arrange(from);
	}

	private readonly go = (id: string) =>
		goTo(this.editor, this.outline.headings, id);

	private readonly fold = (id: string) => {
		const { folded } = this.options;
		if (!folded.delete(id)) folded.add(id);
		this.draw(true);
	};
	private readonly foldThem = (close: boolean) => {
		const { folded } = this.options;
		for (const id of parentsOf(this.outline.headings))
			if (close) folded.add(id);
			else folded.delete(id);
		this.draw(true);
	};

	/* ------------------------------ where ------------------------------ */

	/** Everything to its place, by the room there is and what was chosen. */
	private arrange(from?: HTMLElement | null) {
		const { root, editor, outline, options, prefs } = this;
		const mode = editor.getMode();
		const now = fit(
			{
				...this.state,
				single: mode !== "split" && root.dataset.layout !== "compact",
				narrow: isNarrow(),
				some: outline.headings.length > 1,
				pages: options.pages.length > 0,
			},
			prefs,
		);
		this.fit = now;
		this.measure();
		const { beside, panel } = now;
		this.beside.dataset.look = beside ?? "none";
		if (beside !== "dashes") this.dashes.leave();
		const right = { list: LIST, dashes: DASHES, none: 0 }[beside ?? "none"];
		const left = panel ? PANEL : 0;
		editor.setRoom(NAME, left || right ? { left, right } : null);
		if (panel && !this.panel) this.openPanel(from);
		else if (!panel && this.panel) this.closePanel(from);
		const { drawer } = this;
		if (
			drawer &&
			(now.button !== "drawer" || drawer.drawer.side !== prefs.drawer)
		)
			void drawer.drawer.close();
		this.draw();
		this.tell();
	}

	private told = "";
	/** The button looks otherwise now: the editor's, or that of the host. */
	private tell() {
		const { button } = this;
		const now = `${button.kind} ${button.open} ${this.prefs.drawer}`;
		if (now === this.told) return;
		this.told = now;
		this.editor.refresh();
		this.options.onButton(button);
	}

	/** Clear of what the look has over the text, and of its scrollbar. */
	private measure() {
		const { root } = this;
		const stage = root.querySelector<HTMLElement>(".fo-stage");
		const scroller = root.querySelector<HTMLElement>("[data-scroller]");
		if (!stage) return;
		const frame = root.getBoundingClientRect();
		const box = stage.getBoundingClientRect();
		const style = scroller && getComputedStyle(scroller);
		const over = Number.parseFloat(style?.scrollPaddingTop ?? "") || 0;
		const under = Number.parseFloat(style?.scrollPaddingBottom ?? "") || 0;
		this.high = box.height;
		this.span = {
			top: Math.round(box.top - frame.top + Math.max(16, over + 4)),
			bottom: Math.round(frame.bottom - box.bottom + Math.max(16, under)),
		};
		for (const each of [this.beside, this.panel?.element]) {
			each?.style.setProperty("--top", `${this.span.top}px`);
			each?.style.setProperty("--bottom", `${this.span.bottom}px`);
			each?.style.setProperty(
				"--middle",
				`${Math.round(box.top - frame.top + box.height / 2)}px`,
			);
			if (scroller)
				each?.style.setProperty(
					"--bar",
					`${scroller.offsetWidth - scroller.clientWidth}px`,
				);
		}
	}

	private draw(glides = false) {
		const { outline, options, fit: now } = this;
		const { headings, current } = outline;
		const shown = this.drawer?.list;
		if (now?.beside === "dashes")
			this.dashes.draw(headings, current, this.high, now.canList);
		if (now?.beside !== "list" && !shown) return;
		const rows = rowsOf(outline, options.folded);
		if (now?.beside === "list") this.list.draw(rows, glides);
		shown?.draw(rows, glides);
		const parents = parentsOf(headings);
		const all = parents.every((id) => options.folded.has(id));
		for (const each of [this.foldAll, this.inDrawer])
			each?.draw(parents.length > 0, all);
	}

	/* ------------------------------ pages ------------------------------ */

	private openPanel(from?: HTMLElement | null) {
		const { editor, options, root } = this;
		const element = el("aside", "fo-floating yol-panel");
		const parts = options.pages.map((page) =>
			partOf(page, { editor, where: "panel", close: async () => {} }),
		);
		const label = parts.map(({ title }) => editor.t(title)).join(" · ");
		element.setAttribute("aria-label", label);
		const pages = new Pages(element, editor.t, parts, label, (page) =>
			this.set({ page }),
		);
		this.panel = { element, pages };
		this.measure();
		// With the document it is there from the start: nothing comes then.
		if (this.fresh) element.dataset.open = "";
		root.append(element);
		pages.show(this.prefs.page);
		if (this.fresh) return;
		this.origin(element, from);
		void element.offsetWidth;
		element.dataset.open = "";
	}

	private closePanel(from?: HTMLElement | null) {
		const { panel } = this;
		if (!panel) return;
		this.panel = null;
		const { element, pages } = panel;
		this.origin(element, from);
		delete element.dataset.open;
		element.inert = true;
		setTimeout(
			() => {
				pages.destroy();
				element.remove();
			},
			isCalm() ? 0 : LEAVES_MS,
		);
	}

	/** It comes out of its button, and goes back into it. */
	private origin(element: HTMLElement, from?: HTMLElement | null) {
		const button =
			from ?? this.root.querySelector<HTMLElement>(`[data-item="${ITEMS[0]}"]`);
		if (!button) return;
		const { left, top, width, height } = button.getBoundingClientRect();
		const frame = this.root.getBoundingClientRect();
		const x = left + width / 2 - frame.left - element.offsetLeft;
		const y = top + height / 2 - frame.top - element.offsetTop;
		element.style.transformOrigin = `${x}px ${y}px`;
	}

	/* ------------------------------ drawer ----------------------------- */

	private openDrawer(page: string) {
		const { editor, options, root, prefs } = this;
		const { activeElement: active } = document;
		const writing =
			active instanceof HTMLElement && root.contains(active) ? active : null;
		const isTouch = matches("(pointer: coarse)");
		// The keyboard would be over half of it.
		if (isTouch) writing?.blur();
		const all = new FoldAll(editor.t, this.foldThem);
		let chose = false;
		const close = () => {
			chose = true;
			return drawer.close();
		};
		const parts: Part[] = [
			{
				key: NAME,
				title: "toc.title",
				action: all.element,
				render: (element) => {
					const list = new HeadingList(
						editor.t,
						(id) => {
							void close();
							this.go(id);
						},
						this.fold,
					);
					element.append(list.element);
					if (this.drawer) this.drawer.list = list;
					this.inDrawer = all;
					this.draw();
				},
			},
			...options.pages.map((each) =>
				partOf(each, { editor, where: "drawer", close }),
			),
		];
		const label = parts.map(({ title }) => editor.t(title)).join(" · ");
		const drawer = new Drawer(editor.layer, prefs.drawer, label, () => {
			const { drawer: gone } = this;
			this.drawer = null;
			this.inDrawer = null;
			options.onDrawer(null);
			this.tell();
			setTimeout(() => gone?.pages.destroy(), isCalm() ? 0 : LEAVES_MS + 60);
			if (!isTouch && !chose) writing?.focus({ preventScroll: true });
		});
		const pages = new Pages(drawer.element, editor.t, parts, label, (page) =>
			this.options.prefs.set({ page }),
		);
		this.drawer = { drawer, pages };
		drawer.open();
		pages.show(page);
		// Its rows have a place only now.
		this.drawer.list?.follow();
		if (!isTouch) drawer.element.focus({ preventScroll: true });
		options.onDrawer(() => void drawer.close());
		this.tell();
	}
}

/** Folds all of them, or the other way round; not there without any to fold. */
class FoldAll {
	readonly element: HTMLButtonElement;
	private all = false;

	constructor(
		private readonly t: Editor["t"],
		run: (close: boolean) => void,
	) {
		this.element = button("fo-icon-btn", ICONS.fold, t("toc.foldAll"), () =>
			run(!this.all),
		);
	}

	draw(some: boolean, all: boolean) {
		this.element.hidden = !some;
		if (all === this.all || !some) return;
		this.all = all;
		relabel(
			this.element,
			all ? ICONS.unfold : ICONS.fold,
			this.t(all ? "toc.unfoldAll" : "toc.foldAll"),
		);
	}
}
