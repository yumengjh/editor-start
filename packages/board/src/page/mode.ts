import {
	centerOf,
	cornersOf,
	distance,
	type Point,
	type Rect,
	rectOfPoints,
} from "../core/geometry";
import {
	type BoardColor,
	type BoardElement,
	emptyBoard,
	type InkTool,
} from "../core/model";
import type { ChangeOrigin } from "../core/store";
import { type Messages, messagesFor } from "../locale";
import type { BoardTool, PointerTool } from "../options";
import { button, h } from "../ui/dom";
import { icons } from "../ui/icons";
import { Inspector, noteChoices, shapeChoices } from "../ui/inspector";
import { Popovers } from "../ui/popover";
import { isPen, type Pens, Tray, type TrayHost } from "../ui/tray";
import { Arranger, type Gesture } from "../view/arrange";
import {
	applyMatrix,
	type DrawContext,
	drawElement,
	drawPrimitive,
	ImageCache,
} from "../view/canvas";
import { pickImages, storeSoon } from "../view/files";
import { type Camera, Scene } from "../view/scene";
import type { EditorBlock, OpenedPage, PageCover, PageEditor } from "./editor";
import { Sheets } from "./sheets";

/** What stays from one time to the next, for as long as the page is open. */
export interface Kept {
	pens: Pens;
	tool: PointerTool;
}

export interface PageMode {
	name: string;
	title: string;
	kept: Kept;
	/** What can be added besides what is drawn. */
	tools: readonly BoardTool[];
	messages?: Parameters<typeof messagesFor>[1];
	onError(error: unknown): void;
}

/** Two fingers that move the page: where they are, how far apart, how fast. */
interface Pan {
	x: number;
	y: number;
	spread: number;
	/** It was spread enough to be meant: from then on the page changes its size. */
	pinching: boolean;
	vx: number;
	vy: number;
	time: number;
}

const MAX_ZOOM = 4;
/** Fingers that only scroll are never quite as far apart as they were. */
const PINCH = 1.08;
const FLIGHT_MS = 260;
/** What is added is a little smaller than on a board: there is text around it. */
const HANDY = 0.85;
/** The tray and what sticks out of it, at the bottom of the page. */
const TRAY = 120;
const TOAST_MS = 3500;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarse = () => matchMedia("(pointer: coarse)").matches;

/**
 * The page as something to draw on. What is on it is in the document; here is a
 * copy of what is near, in the space of the page, and what changes of it is
 * written back as one step.
 */
export class PageDrawing extends Scene implements TrayHost {
	readonly messages: Messages;
	readonly pens: Pens;
	surface!: HTMLElement;
	camera: Camera = { x: 0, y: 0, z: 1 };
	/** Over text: one is to see what it is around. */
	protected readonly shapeFill = "none";
	private readonly hands = new Arranger(this);
	private page: OpenedPage | null = null;
	private sheets!: Sheets;
	private readonly canvas = h("canvas", { class: "yb-page-live" });
	private readonly bar = h("div", {
		class: "yb-glass yb-bar yb-page-actions",
		attrs: { role: "toolbar" },
	});
	private barKey = "";
	private readonly frameBox = h(
		"div",
		{ class: "yb-page yb-page-frame" },
		this.bar,
	);
	private readonly toast = h("div", {
		class: "yb-toast yb-page-toast",
		attrs: { role: "status" },
	});
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly images = new ImageCache(() => this.redraw());
	private popovers: Popovers | null = null;
	private inspector: Inspector | null = null;
	private tray: Tray | null = null;
	private barRoot: HTMLElement | null = null;
	private undoButton: HTMLButtonElement | null = null;
	private redoButton: HTMLButtonElement | null = null;
	private zoomValue: HTMLButtonElement | null = null;
	/** Steps made here: undoing stops where drawing began. */
	private steps = 0;
	private undone = 0;
	private own = false;

	private readonly pointers = new Map<number, Point>();
	private gesture: Gesture | null = null;
	private active = -1;
	/** Two fingers, or one after a pen was used: they move the page. */
	private scrolling: Pan | null = null;
	private penSeen = false;
	private penDown = false;
	/** The frame of a movement that goes on by itself. */
	private motion = 0;

	constructor(
		private readonly editor: PageEditor,
		private readonly options: PageMode,
	) {
		super(emptyBoard(), "none");
		this.messages = messagesFor(editor.locale, options.messages);
		this.pens = options.kept.pens;
		this.bar.setAttribute("aria-label", this.messages.page.selected);
	}

	/** For `editor.openCover()`. */
	cover(): PageCover {
		return {
			name: this.options.name,
			title: this.options.title,
			render: (surface, page) => this.open(surface, page),
			bar: (bar) => this.fillBar(bar),
			key: (event) => this.key(event),
			back: () => this.back(),
			onClose: () => {
				this.drop();
				this.endEdit();
			},
		};
	}

	/* ------------------------------- opening ------------------------------ */

	private open(surface: HTMLElement, page: OpenedPage) {
		this.page = page;
		this.surface = surface;
		this.sheets = new Sheets(page, surface);
		surface.classList.add("yb-page-surface");
		surface.append(this.canvas, this.frameBox);
		const cleanups: (() => void)[] = [];
		const on = (
			target: EventTarget,
			type: string,
			listener: (e: never) => void,
			options?: AddEventListenerOptions,
		) => {
			target.addEventListener(type, listener as EventListener, options);
			cleanups.push(() =>
				target.removeEventListener(type, listener as EventListener, options),
			);
		};
		on(surface, "pointerdown", (e: PointerEvent) => this.down(e));
		on(surface, "pointermove", (e: PointerEvent) => this.move(e));
		on(surface, "pointerup", (e: PointerEvent) => this.up(e));
		on(surface, "pointercancel", (e: PointerEvent) => this.lost(e));
		on(surface, "pointerleave", () => this.hideRubber());
		on(surface, "contextmenu", (e: Event) => {
			if (!this.isOther(e)) e.preventDefault();
		});
		// Safari looks for words to select, or to look up, under a finger or a pen.
		on(
			surface,
			"touchstart",
			(e: TouchEvent) => {
				if (!this.isOther(e)) e.preventDefault();
			},
			{ passive: false },
		);
		on(page.scroller, "scroll", () => {
			this.hideRubber();
			this.redraw();
		});
		on(surface, "wheel", (e: WheelEvent) => this.wheel(e), { passive: false });
		// Trackpad pinches in Safari on a Mac; elsewhere they are wheel events.
		let zoom = 1;
		on(surface, "gesturestart", (e: Event) => {
			e.preventDefault();
			zoom = page.zoom;
		});
		on(surface, "gesturechange", (e: MouseEvent & { scale: number }) => {
			e.preventDefault();
			if (this.pointers.size) return;
			this.stop();
			this.zoomTo(zoom * e.scale, { x: e.clientX, y: e.clientY });
		});
		on(surface, "dragover", (e: DragEvent) => {
			if (!this.offers("image")) return;
			e.preventDefault();
			e.stopPropagation();
		});
		on(surface, "drop", (e: DragEvent) => {
			const files = [...(e.dataTransfer?.files ?? [])];
			if (!files.length || !this.offers("image")) return;
			// The editor would put them between two blocks.
			e.preventDefault();
			e.stopPropagation();
			this.look();
			void this.addImages(files, this.toBoard(this.at(e)));
		});
		on(document, "copy", (e: ClipboardEvent) => this.onCopy(e, false));
		on(document, "cut", (e: ClipboardEvent) => this.onCopy(e, true));
		on(document, "paste", (e: ClipboardEvent) => this.onPaste(e));
		on(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") this.endEdit();
		});
		on(window, "resize", () => this.outdated());
		if (window.visualViewport)
			on(window.visualViewport, "resize", () => this.revealEditor());
		cleanups.push(
			this.editor.subscribe(({ origin }) => {
				this.count(origin);
				this.outdated();
			}),
		);
		this.sync();
		this.cursor();
		return () => {
			this.drop();
			this.stop();
			this.closeEditor();
			cancelAnimationFrame(this.frameRequest);
			this.frameRequest = 0;
			clearTimeout(this.toastTimer);
			for (const cleanup of cleanups) cleanup();
			surface.classList.remove("yb-page-surface");
			this.mark(new Map());
			this.canvas.remove();
			this.frameBox.remove();
			this.page = null;
		};
	}

	private fillBar(bar: HTMLElement) {
		const m = this.messages;
		const layer = h("div", { class: "yb-page-layer" });
		this.popovers = new Popovers({
			root: layer,
			layer,
			focus: () => this.focus(),
		});
		this.inspector = new Inspector(this, this.popovers);
		const adds = this.options.tools.length > 0;
		this.tray = new Tray(
			this,
			this.popovers,
			() => this.leave(),
			adds ? (anchor) => this.addPanel(anchor) : undefined,
		);
		this.undoButton = button(m.undo, icons.undo, () => this.undo());
		this.redoButton = button(m.redo, icons.redo, () => this.redo());
		this.zoomValue = h("button", {
			class: "yb-zoom-value",
			label: m.zoomReset,
			attrs: { type: "button" },
			on: { click: () => this.fly(1) },
		});
		const root = h(
			"div",
			{ class: "yb-page yb-page-bar" },
			layer,
			h(
				"div",
				{ class: "yb-page-row" },
				h(
					"div",
					{ class: "yb-page-left" },
					h(
						"div",
						{ class: "yb-glass yb-page-steps" },
						this.undoButton,
						this.redoButton,
					),
					h(
						"div",
						{ class: "yb-glass yb-page-zoom" },
						button(m.zoomOut, icons.minus, () => this.zoomBy(1 / 1.25)),
						this.zoomValue,
						button(m.zoomIn, icons.plus, () => this.zoomBy(1.25)),
					),
				),
				this.tray.el,
			),
			this.toast,
		);
		const theme = () => {
			root.dataset.theme = this.editor.getTheme();
			this.frameBox.dataset.theme = root.dataset.theme;
			this.redraw();
		};
		theme();
		const observer = new MutationObserver(theme);
		if (this.editor.root)
			observer.observe(this.editor.root, { attributeFilter: ["data-theme"] });
		bar.append(root);
		this.barRoot = root;
		this.refresh();
		this.showZoom();
		return () => {
			observer.disconnect();
			this.popovers?.destroy();
			this.popovers = this.tray = this.inspector = this.barRoot = null;
		};
	}

	private refresh() {
		this.tray?.refresh();
		const { canUndo, canRedo } = this.editor.store.state;
		const { pending } = this.store;
		if (this.undoButton)
			this.undoButton.disabled = !pending && (!this.steps || !canUndo);
		if (this.redoButton) this.redoButton.disabled = !this.undone || !canRedo;
	}
	private showZoom() {
		if (this.zoomValue) {
			const percent = Math.round((this.page?.zoom ?? 1) * 100);
			this.zoomValue.textContent = `${percent}%`;
			// Where there is no room it is only there to go back by.
			this.zoomValue.parentElement?.toggleAttribute(
				"data-larger",
				percent !== 100,
			);
		}
	}

	/** All that is not drawn, in one panel: there is room for one button only. */
	private addPanel(anchor: HTMLElement) {
		const m = this.messages;
		const pick = (run: () => void) => () => {
			this.popovers?.close();
			this.stop();
			this.look();
			run();
		};
		const line = (tool: "text" | "image", run: () => void) =>
			this.offers(tool) &&
			h(
				"button",
				{ class: "yb-add-row", attrs: { type: "button" }, on: { click: run } },
				h("span", { class: "yb-item-icon", html: icons[tool] }),
				h("span", {}, m.tools[tool]),
			);
		const rows = [
			line(
				"text",
				pick(() => this.addText()),
			),
			line("image", () => {
				this.popovers?.close();
				void pickImages().then((files) => {
					this.look();
					return this.addImages(files);
				});
			}),
		].filter((row) => row !== false);
		const panel = h(
			"div",
			{ class: "yb-add-panel" },
			...(rows.length ? [h("div", { class: "yb-add-rows" }, ...rows)] : []),
			...(this.offers("sticky")
				? [noteChoices(m, (color) => pick(() => this.addSticky(color))())]
				: []),
			...(this.offers("shape")
				? [
						shapeChoices(m, {
							shape: (kind) => pick(() => this.addShape(kind))(),
							line: (route, arrowEnd) =>
								pick(() => this.addLine(route, arrowEnd))(),
						}),
					]
				: []),
		);
		this.popovers?.open(anchor, panel, m.tools.add);
	}

	fail(message: string, error: unknown) {
		this.options.onError(error);
		this.toast.textContent = message;
		this.toast.dataset.open = "true";
		clearTimeout(this.toastTimer);
		this.toastTimer = setTimeout(() => {
			this.toast.dataset.open = "false";
		}, TOAST_MS);
	}

	/* ------------------------------ the scene ----------------------------- */

	get readOnly() {
		return false;
	}
	protected get gone() {
		return this.page === null;
	}
	offers(tool: BoardTool) {
		return tool === "draw" || this.options.tools.includes(tool);
	}
	focus() {
		this.surface.focus({ preventScroll: true });
	}
	protected get owns() {
		const { activeElement } = document;
		return (
			this.page !== null &&
			(activeElement === this.surface || activeElement === document.body)
		);
	}
	arrange() {
		if (this.getTool() !== "lasso") this.setTool("lasso");
	}
	protected get unit() {
		return HANDY / Math.min(2, Math.max(0.25, this.camera.z));
	}
	at(e: { clientX: number; clientY: number }): Point {
		const box = this.surface.getBoundingClientRect();
		return { x: e.clientX - box.left, y: e.clientY - box.top };
	}
	/** Where the space of the page is on the surface. */
	private look() {
		if (!this.page) return;
		const { scale, left } = this.sheets.space();
		const surface = this.surface.getBoundingClientRect();
		this.camera = { x: left - surface.left, y: 0, z: scale };
	}
	visible(): Rect {
		const surface = this.surface.getBoundingClientRect();
		const view = this.inView();
		const from = this.toBoard({
			x: view.left - surface.left,
			y: view.top - surface.top,
		});
		return {
			...from,
			w: (view.right - view.left) / this.camera.z,
			// What is put in the middle is not to be behind the tray.
			h: Math.max(80, view.bottom - view.top - TRAY) / this.camera.z,
		};
	}

	/** The part of the page that one sees, in the coordinates of the viewport. */
	private inView() {
		const surface = this.surface.getBoundingClientRect();
		const port = (this.page?.scroller ?? this.surface).getBoundingClientRect();
		return {
			left: Math.max(surface.left, port.left, 0),
			top: Math.max(surface.top, port.top, 0),
			right: Math.min(surface.right, port.right, window.innerWidth),
			bottom: Math.min(surface.bottom, port.bottom, window.innerHeight),
		};
	}
	private get isDark() {
		const color = this.page ? getComputedStyle(this.page.text).color : "";
		const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
		// Light text: the page is dark.
		return r + g + b > 384;
	}
	protected get colors() {
		return {
			ink: this.page ? getComputedStyle(this.page.text).color : "#1c1c1e",
			paper: this.isDark ? "#1c1c1e" : "#ffffff",
		};
	}

	/* ----------------------------- the document --------------------------- */

	/** As the document has it; what differs is only here so far. */
	private base = new Map<string, BoardElement>();
	private stale = false;
	private loading = false;
	/** Pictures that got their address while they were moved. */
	private readonly arrived = new Map<string, string>();

	/** The text may be another, and the page has not drawn it yet. */
	private outdated() {
		this.stale = true;
		this.redraw();
	}
	private sync() {
		this.stale = false;
		const next = this.sheets.read();
		this.base = new Map(next.map((el) => [el.id, el]));
		const now = this.store.elements;
		if (now.length === next.length && now.every((el, i) => el === next[i]))
			return;
		this.loading = true;
		this.store.reset({ version: 1, elements: next });
		this.loading = false;
	}

	protected changed(origin: ChangeOrigin | null) {
		if (this.loading) return;
		if (origin === "edit") {
			const next = this.store.elements.map((el) => {
				const src = el.type === "image" && this.arrived.get(el.src);
				return src ? { ...el, src } : el;
			});
			this.write(this.sheets.with(next));
			this.base = new Map(this.store.elements.map((el) => [el.id, el]));
			this.stale = true;
		}
		this.redraw();
	}
	/** One step to undo; no caret, and so no keyboard. */
	private write(blocks: EditorBlock[]) {
		this.own = true;
		try {
			this.editor.store.commit(blocks, { focus: null });
		} catch (error) {
			this.options.onError(error);
		} finally {
			this.own = false;
		}
	}

	protected storePicture(file: File) {
		return storeSoon(
			file,
			(picture) => this.editor.storeImage(picture),
			(error) => this.fail(this.messages.page.notKept, error),
		);
	}
	/** Also when the page is written in again by then. */
	protected follow(id: string, later: Promise<string>) {
		const el = this.store.lookup(id);
		if (el?.type !== "image") return;
		const { src } = el;
		void later.then((address) => {
			this.arrived.set(src, address);
			this.editor.replacePicture(src, address);
		});
	}

	private readonly fresh = new Set<string>();
	protected appear(ids: readonly string[]) {
		for (const id of ids) this.fresh.add(id);
		this.redraw();
	}

	/* -------------------------------- zoom -------------------------------- */

	private zoomTo(zoom: number, at?: Point) {
		this.page?.magnify(Math.min(MAX_ZOOM, zoom), at);
		this.redraw();
		this.showZoom();
	}

	/** Slowly enough to see where one gets to. */
	private fly(to: number, done?: () => void) {
		this.stop();
		const from = this.page?.zoom ?? 1;
		if (from === to || reduced()) {
			this.zoomTo(to);
			return done?.();
		}
		this.goal = to;
		const start = performance.now();
		const step = (now: number) => {
			const t = Math.min(1, Math.max(0, (now - start) / FLIGHT_MS));
			this.zoomTo(from * (to / from) ** (1 - (1 - t) ** 3));
			if (t < 1) this.motion = requestAnimationFrame(step);
			else {
				this.stop();
				done?.();
			}
		};
		this.motion = requestAnimationFrame(step);
	}
	/** Pressed again while it still moves: on from where it gets to. */
	private goal: number | null = null;
	private zoomBy(by: number) {
		const zoom = (this.goal ?? this.page?.zoom ?? 1) * by;
		// Steps up and down meet at 100 % again.
		const to = Math.abs(zoom - 1) < 0.05 ? 1 : zoom;
		this.fly(Math.min(MAX_ZOOM, Math.max(1, to)));
	}

	private wheel(e: WheelEvent) {
		this.stop();
		if (!e.ctrlKey && !e.metaKey) return;
		// Else the browser makes all of the page larger, these tools too.
		e.preventDefault();
		if (this.gesture) return;
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
		const step = Math.max(-60, Math.min(60, e.deltaY * unit));
		this.zoomTo((this.page?.zoom ?? 1) * Math.exp(-step * 0.008), {
			x: e.clientX,
			y: e.clientY,
		});
	}

	/** The tick: one sees where in the text one was. */
	private leave() {
		this.popovers?.close();
		this.endEdit();
		this.fly(1, () => this.page?.close());
	}

	/* -------------------------------- tools ------------------------------- */

	getTool() {
		return this.options.kept.tool;
	}
	setTool(tool: PointerTool) {
		this.endEdit();
		this.options.kept.tool = tool;
		this.store.select([]);
		this.overlay = {};
		this.cursor();
		this.refresh();
		this.redraw();
	}
	setPen(tool: InkTool, style: { color?: BoardColor; size?: number }) {
		if (style.color !== undefined) this.pens[tool].color = style.color;
		if (style.size !== undefined) this.pens[tool].size = style.size;
		this.refresh();
	}
	private cursor(name = this.getTool() === "eraser" ? "none" : "crosshair") {
		this.surface.style.cursor = name;
	}

	/* -------------------------------- steps ------------------------------- */

	/** The document changed: is there a step more to undo, or one less? */
	private count(origin: string) {
		if (origin === "undo") {
			this.steps = Math.max(0, this.steps - 1);
			this.undone++;
		} else if (origin === "redo") {
			this.undone = Math.max(0, this.undone - 1);
			this.steps++;
		} else if (this.own) {
			this.steps++;
			this.undone = 0;
		} else if (origin !== "remote") {
			// Someone else's step is on top: theirs is not to be undone here.
			this.steps = this.undone = 0;
		}
		this.refresh();
	}

	undo() {
		const { revision, pending } = this.store;
		this.endEdit();
		// Dropping a text that is still empty was all there was to undo.
		if (pending && revision === this.store.revision) return;
		if (!this.steps) return;
		this.store.select([]);
		this.editor.store.undo(true);
	}
	redo() {
		this.endEdit();
		if (!this.undone) return;
		this.store.select([]);
		this.editor.store.redo(true);
	}

	private key(e: KeyboardEvent): boolean {
		const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
		if (e.metaKey || e.ctrlKey) {
			if (e.altKey) return false;
			switch (key) {
				case "=":
				case "+":
				case "-":
					this.zoomBy(key === "-" ? 1 / 1.25 : 1.25);
					return true;
				case "0":
					this.fly(1);
					return true;
				case "z":
				case "y":
					if (key === "y" || e.shiftKey) this.redo();
					else this.undo();
					return true;
				case "a":
					// Else all of the editor's page is marked.
					return true;
			}
			if (key === "d" && e.shiftKey) return false;
			return this.hands.withMod(key, e);
		}
		if (e.altKey) return false;
		if (this.hands.command(key, e)) return true;
		if (this.hands.takesLetters) {
			this.look();
			this.hands.typing(e);
			return false;
		}
		const tool = {
			p: "pen",
			m: "marker",
			b: "pencil",
			e: "eraser",
			l: "lasso",
		}[key];
		if (!tool || e.shiftKey) return false;
		this.setTool(tool as PointerTool);
		return true;
	}

	private back(): boolean {
		if (this.popovers?.close()) return true;
		if (this.gesture) {
			this.drop();
			return true;
		}
		if (this.editing) {
			this.endEdit();
			return true;
		}
		if (!this.store.selection.size) return false;
		this.store.select([]);
		return true;
	}

	/** Keep the text above the on-screen keyboard, and off the tray. */
	protected revealEditor() {
		const el = this.editing && this.store.lookup(this.editing);
		if (!el || el.type === "line" || !this.page) return;
		const box = rectOfPoints(cornersOf(el).map(this.toScreen));
		const surface = this.surface.getBoundingClientRect();
		const view = this.inView();
		const viewport = window.visualViewport;
		const end = viewport
			? Math.min(view.bottom, viewport.offsetTop + viewport.height)
			: view.bottom;
		const bottom = end - (coarse() ? 16 : TRAY);
		const top = view.top + 12;
		const from = surface.top + box.y;
		const to = from + box.h;
		// Its start is what is seen of one that is too high.
		const by = to > bottom ? Math.min(to - bottom, from - top) : from - top;
		if (to > bottom || by < 0) this.page.scrollBy(0, by);
	}

	/* ------------------------------ pointers ------------------------------ */

	/** The press is for the text field or the buttons, not for the page. */
	private isOther(e: Event) {
		return (
			e.target instanceof Element &&
			e.target.closest(".yb-field, .yb-page-actions") !== null
		);
	}

	private down(e: PointerEvent) {
		if (this.isOther(e)) return;
		// A palm resting on the screen while the pen draws.
		if (e.pointerType === "touch" && this.penDown) return;
		e.preventDefault();
		this.stop();
		this.look();
		this.endEdit();
		this.focus();
		this.surface.setPointerCapture(e.pointerId);
		if (e.pointerType === "pen") this.penSeen = this.penDown = true;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (e.pointerType === "touch" && (this.penSeen || this.pointers.size > 1)) {
			this.drop();
			this.scrolling = this.pan(e.timeStamp);
			return;
		}
		if (this.pointers.size > 1 || e.button !== 0) return;
		this.active = e.pointerId;
		// Something of the text may have moved without a change, such as a picture
		// that has loaded.
		this.sync();
		this.gesture = this.start(e);
	}

	private start(e: PointerEvent): Gesture | null {
		const { hands } = this;
		const { selection } = this.store;
		const at = this.at(e);
		const tool = this.getTool();
		hands.press(at);
		if (isPen(tool)) return hands.drawing(tool, e);
		if (tool === "eraser") return hands.erasing(at);
		const grip = hands.gripAt(at, e.pointerType === "touch" ? 20 : 10);
		if (grip) return hands.gripping(grip, at);
		const el = hands.elementAt(at, e);
		// Strokes are often around something: a press on one may begin a lasso.
		if (el && (el.type !== "ink" || selection.has(el.id))) {
			const picked = selection.has(el.id);
			if (!picked && !e.shiftKey) this.store.select([el.id]);
			return hands.moving(at, { el, picked }, e);
		}
		return hands.inFrame(at) ? hands.moving(at, null, e) : hands.lassoing(at);
	}

	private pan(time: number): Pan {
		const all = [...this.pointers.values()];
		const count = Math.max(1, all.length);
		const x = all.reduce((sum, p) => sum + p.x, 0) / count;
		const y = all.reduce((sum, p) => sum + p.y, 0) / count;
		const spread =
			all.reduce((sum, p) => sum + distance(p, { x, y }), 0) / count;
		return { x, y, spread, pinching: false, vx: 0, vy: 0, time };
	}

	private panned(before: Pan, time: number) {
		const now = this.pan(time);
		const ms = Math.max(1, time - before.time);
		const [dx, dy] = [before.x - now.x, before.y - now.y];
		now.vx = before.vx * 0.6 + (dx / ms) * 0.4;
		now.vy = before.vy * 0.6 + (dy / ms) * 0.4;
		this.page?.scrollBy(dx, dy);
		this.scrolling = now;
		if (this.pointers.size < 2 || !before.spread || !now.spread) return;
		const by = now.spread / before.spread;
		now.pinching = before.pinching || Math.max(by, 1 / by) > PINCH;
		if (before.pinching) this.zoomTo((this.page?.zoom ?? 1) * by, now);
		// Not yet: how far apart they were at first is what counts.
		else if (!now.pinching) now.spread = before.spread;
	}

	private move(e: PointerEvent) {
		if (!this.pointers.has(e.pointerId)) return this.hover(e);
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.scrolling) this.panned(this.scrolling, e.timeStamp);
		else if (e.pointerId === this.active) this.gesture?.move(this.at(e), e);
	}

	private up(e: PointerEvent) {
		if (!this.pointers.delete(e.pointerId)) return;
		if (e.pointerType === "pen") this.penDown = false;
		if (this.scrolling) return this.lifted(e.timeStamp);
		if (e.pointerId !== this.active) return;
		const { gesture } = this;
		this.gesture = null;
		this.active = -1;
		this.busy = false;
		gesture?.end(this.at(e), e);
		this.redraw();
	}

	private lost(e: PointerEvent) {
		if (!this.pointers.delete(e.pointerId)) return;
		if (e.pointerType === "pen") this.penDown = false;
		if (this.scrolling) this.lifted(Number.POSITIVE_INFINITY);
		else if (e.pointerId === this.active) this.drop();
	}

	/** A finger left while the page is moved: the other one goes on, or it coasts. */
	private lifted(now: number) {
		const { scrolling } = this;
		if (!scrolling) return;
		if (this.pointers.size) {
			this.scrolling = this.pan(scrolling.time);
			return;
		}
		this.scrolling = null;
		const { zoom } = this.page ?? { zoom: 1 };
		// Nearly as large as it was is meant to be just that.
		if (zoom > 1 && zoom < 1.1) return this.fly(1);
		let { vx, vy } = scrolling;
		if (now - scrolling.time > 60 || Math.hypot(vx, vy) < 0.15 || reduced())
			return;
		let last = performance.now();
		const step = (time: number) => {
			const ms = Math.min(40, Math.max(0, time - last));
			last = time;
			const moved = this.page?.scrollBy(vx * ms, vy * ms);
			const slower = 0.996 ** ms;
			vx *= slower;
			vy *= slower;
			this.motion =
				moved && Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
		};
		this.motion = requestAnimationFrame(step);
	}
	private stop() {
		cancelAnimationFrame(this.motion);
		this.motion = 0;
		this.goal = null;
	}

	/** Give up the press under way, as if it had not happened. */
	private drop() {
		const { gesture } = this;
		this.gesture = null;
		this.active = -1;
		this.busy = false;
		gesture?.cancel();
		this.redraw();
	}

	private hover(e: PointerEvent) {
		if (e.pointerType === "touch") return;
		if (this.isOther(e)) return this.hideRubber();
		const tool = this.getTool();
		const at = this.at(e);
		if (tool === "eraser") {
			this.overlay = { eraser: at };
			return this.redrawOverlay();
		}
		if (tool !== "lasso") return;
		const { hands } = this;
		const grip = hands.gripAt(at, 9);
		if (grip) return this.cursor(hands.gripCursor(grip));
		const el = hands.elementAt(at, e);
		const moves =
			(el && (el.type !== "ink" || this.store.selection.has(el.id))) ||
			hands.inFrame(at);
		this.cursor(moves ? "move" : "crosshair");
	}
	private hideRubber() {
		if (!this.overlay.eraser || this.gesture) return;
		this.overlay = {};
		this.redrawOverlay();
	}

	/* ------------------------------- drawing ------------------------------ */

	private frameRequest = 0;
	redraw() {
		if (!this.page || this.frameRequest) return;
		this.frameRequest = requestAnimationFrame(() => {
			this.frameRequest = 0;
			this.draw();
		});
	}
	redrawOverlay() {
		this.redraw();
	}

	private draw() {
		if (!this.page) return;
		if (this.stale && !this.gesture && !this.store.pending) this.sync();
		this.look();
		const live = this.live();
		const marks = new Map<string, string>();
		for (const { id } of live) marks.set(id, "0");
		for (const id of this.erasing) marks.set(id, "0.25");
		this.mark(marks);
		this.paint(live);
		this.placeEditor();
		this.showBar();
		this.refresh();
		for (const id of this.fresh) this.pop(id);
	}

	/** What the document does not have like this yet, and lines that go there. */
	private live(): BoardElement[] {
		const { elements } = this.store;
		const { editing } = this;
		if (!editing && !this.store.pending) return [];
		const others = new Set<string>();
		for (const el of elements)
			if (el.id === editing || this.base.get(el.id) !== el) others.add(el.id);
		return elements.filter(
			(el) =>
				others.has(el.id) ||
				(el.type === "line" &&
					[el.a, el.b].some(({ to }) => to !== undefined && others.has(to))),
		);
	}

	private marked = new Map<string, SVGElement>();
	/** What the document draws: paler, or not to be seen while it is drawn here. */
	private mark(marks: ReadonlyMap<string, string>) {
		for (const [id, node] of this.marked)
			if (!marks.has(id)) {
				node.style.opacity = "";
				this.marked.delete(id);
			}
		for (const [id, opacity] of marks) {
			let node = this.marked.get(id);
			if (!node?.isConnected) node = this.sheets.node(id) ?? undefined;
			if (!node) continue;
			node.style.opacity = opacity;
			this.marked.set(id, node);
		}
	}

	private pop(id: string) {
		if (this.editing === id) return;
		const node = this.sheets.node(id);
		if (!node) return;
		this.fresh.delete(id);
		if (reduced() || !node.animate) return;
		node.style.transformBox = "fill-box";
		node.style.transformOrigin = "center";
		node.animate([{ transform: "scale(0.82)" }, { transform: "none" }], {
			duration: 420,
			easing: "cubic-bezier(0.34, 1.36, 0.5, 1)",
		});
	}

	private clean = true;
	/** On the part of the page that is in view: what moves, and what is selected. */
	private paint(live: readonly BoardElement[]) {
		const { canvas, overlay, store } = this;
		const nothing =
			!live.length && !store.selection.size && !Object.keys(overlay).length;
		if (nothing && this.clean) return;
		const surface = this.surface.getBoundingClientRect();
		const view = this.inView();
		const width = Math.max(1, Math.round(view.right - view.left));
		const height = Math.max(1, Math.round(view.bottom - view.top));
		const x = Math.round(view.left - surface.left);
		const y = Math.round(view.top - surface.top);
		// Twice is fine enough for a line that moves, and four times less to fill.
		this.ratio = Math.min(2, window.devicePixelRatio || 1);
		const { ratio } = this;
		const size = [Math.round(width * ratio), Math.round(height * ratio)];
		if (canvas.width !== size[0] || canvas.height !== size[1]) {
			[canvas.width, canvas.height] = size;
			canvas.style.width = `${width}px`;
			canvas.style.height = `${height}px`;
		}
		canvas.style.left = `${x}px`;
		canvas.style.top = `${y}px`;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		this.clean = nothing;
		const dark = this.isDark;
		// Over the text and the paper as it will be, once it is among them.
		this.surface.style.mixBlendMode =
			overlay.ink?.multiply && !dark ? "multiply" : "";
		if (nothing) return;

		const z = this.camera.z * ratio;
		const d: DrawContext = {
			ctx,
			images: this.images,
			// Alone on this canvas, a marker has nothing to multiply with.
			dark: true,
			view: [z, 0, 0, z, (this.camera.x - x) * ratio, -y * ratio],
			...this.colors,
		};
		for (const el of live)
			drawElement(d, el, store.lookup, el.id !== this.editing);
		if (overlay.ink) {
			const by = 1 / (overlay.inkUnit ?? 1);
			applyMatrix(ctx, d.view, [by, 0, 0, by, 0, 0]);
			drawPrimitive(d, overlay.ink);
		}
		ctx.setTransform(ratio, 0, 0, ratio, -x * ratio, -y * ratio);
		ctx.lineJoin = "round";
		ctx.setLineDash([]);
		this.drawOverlay(ctx);
	}

	/** The buttons over what is selected. */
	private showBar() {
		const selected = this.editing ? [] : this.store.selected;
		const anchor = selected.length ? this.anchorRect() : null;
		this.frameBox.hidden = !anchor;
		this.barRoot?.toggleAttribute("data-writing", this.editing !== null);
		if (!anchor || !this.page) {
			if (this.popovers?.from(this.bar)) this.popovers.close();
			return;
		}
		const key = Inspector.key(selected);
		if (key !== this.barKey && this.inspector) {
			this.barKey = key;
			this.bar.replaceChildren(...this.inspector.items(selected));
		}
		this.frameBox.toggleAttribute("data-busy", this.busy);
		Object.assign(this.frameBox.style, {
			left: `${anchor.x}px`,
			top: `${anchor.y}px`,
			width: `${anchor.w}px`,
			height: `${anchor.h}px`,
		});
		// Above it, or below where that is out of sight; and within the page.
		const surface = this.surface.getBoundingClientRect();
		const view = this.inView();
		const half = this.bar.offsetWidth / 2 + 8;
		const middle = surface.left + centerOf(anchor).x;
		const at = Math.max(view.left + half, Math.min(middle, view.right - half));
		this.bar.style.left = `${at - surface.left - anchor.x}px`;
		const room = Number.parseFloat(
			getComputedStyle(this.page.scroller).scrollPaddingTop,
		);
		const top = view.top + (room || 0);
		const high = this.bar.offsetHeight + 34;
		const start = surface.top + anchor.y;
		const end = start + anchor.h;
		// Where there is no room on either side: over it, in sight.
		const above = start - high >= top;
		const below = end + high + 6 <= view.bottom - TRAY;
		this.bar.dataset.at = above ? "above" : below ? "below" : "inside";
		this.bar.style.top =
			above || below ? "" : `${Math.max(top, start) + 12 - start}px`;
	}
}
