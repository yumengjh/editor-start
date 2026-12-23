import {
	cloneElements,
	type Handle,
	keepTop,
	type Order,
	removeElements,
	reorder,
	translate,
} from "../core/edit";
import {
	bleedOf,
	boundsOf,
	boundsOfAll,
	centerOf,
	contains,
	cornersOf,
	distance,
	inflate,
	intersects,
	lineShape,
	type Matrix,
	type Point,
	pointOnLine,
	type Rect,
	rectOfPoints,
	rotatePoint,
	sideAnchor,
} from "../core/geometry";
import {
	type BoardColor,
	type BoardData,
	type BoardElement,
	type BoxElement,
	emptyBoard,
	type InkTool,
	isTextual,
	type LineElement,
	newId,
	readBoard,
	type ShapeKind,
	type Side,
} from "../core/model";
import { type PathPrimitive, textColorOf } from "../core/paint";
import { BoardStore, type ChangeOrigin } from "../core/store";
import { boardToSvg, type SvgOptions } from "../core/svg";
import { FONT_FAMILY, fitText, LINE_HEIGHT, layoutText } from "../core/text";
import { type Messages, messagesFor } from "../locale";
import {
	BOARD_TOOLS,
	type Board,
	type BoardOptions,
	type BoardTool,
	type BoardUpdate,
	type PngOptions,
	type PointerTool,
} from "../options";
import { Chrome } from "../ui/chrome";
import {
	applyMatrix,
	type DrawContext,
	drawElement,
	drawPrimitive,
	ImageCache,
	resolveColor,
	roundedRect,
} from "./canvas";
import { loadSaved, save, storeImage } from "./files";
import { Input } from "./input";

export interface Camera {
	/** Screen position of the board's origin. */
	x: number;
	y: number;
	z: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
const ACCENT = "#007aff";
/** More visible elements than this are not drawn with every camera move. */
const CROWDED = 500;
const GUIDE = "#ffb300";

/** What input wants drawn on top of the board, in board units. */
export interface Overlay {
	ink?: PathPrimitive;
	/** How many of the ink's units make a board unit. */
	inkUnit?: number;
	lasso?: Point[];
	marquee?: Rect;
	guides?: { axis: "x" | "y"; at: number; from: number; to: number }[];
	/** Where a line that is being drawn would attach. */
	attach?: { id: string; side: Side };
	/** In screen pixels. */
	eraser?: Point;
}

export interface Grip {
	kind: "resize" | "rotate" | "end" | "connect";
	at: Point;
	handle?: Handle;
	end?: "a" | "b";
	side?: Side;
}

/** What the last copy put on the clipboard; shared by the boards on a page. */
let clipboard: { text: string; elements: BoardElement[] } | null = null;
const CLIPBOARD_TYPE = "application/x-yueboard+json";

const reducedMotion = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** Overshoots a little, then settles. */
const spring = (t: number) => 1 - Math.exp(-6 * t) * Math.cos(9 * t) * (1 - t);

export class BoardView implements Board {
	readonly root: HTMLElement;
	readonly store: BoardStore;
	readonly surface: HTMLElement;
	readonly chrome: Chrome;
	camera: Camera = { x: 0, y: 0, z: 1 };
	overlay: Overlay = {};
	/** Strokes under the eraser, removed when it is lifted. */
	erasing: ReadonlySet<string> = new Set();
	/** A drag is under way: the bar over the selection hides. */
	busy = false;
	readonly pens: Record<InkTool, { color: BoardColor; size: number }> = {
		pen: { color: "auto", size: 4 },
		marker: { color: "#ffcc00", size: 24 },
		pencil: { color: "auto", size: 4 },
	};
	messages: Messages;
	width = 0;
	height = 0;

	private options: BoardOptions;
	private tool: PointerTool = "select";
	private readonly scene = document.createElement("canvas");
	private readonly live = document.createElement("canvas");
	private readonly images = new ImageCache(() => this.redraw());
	private readonly input: Input;
	private frameRequest = 0;
	private sceneDirty = true;
	/** The scene as it was last drawn: where, when and how many elements. */
	private drawn = { camera: { x: 0, y: 0, z: 1 }, at: 0, count: 0 };
	private cameraMoved = false;
	private catchUp: ReturnType<typeof setTimeout> | undefined;
	private ratio = 1;
	private placed = false;
	private destroyed = false;
	/** The saved board is being put in place: nothing new to save. */
	private loading = false;
	private readonly cleanups: (() => void)[] = [];
	private readonly pops = new Map<string, number>();
	private flight: { from: Camera; to: Camera; start: number } | null = null;
	private glide: { vx: number; vy: number; last: number } | null = null;
	private editor: {
		id: string;
		field: HTMLTextAreaElement;
		fresh: boolean;
	} | null = null;
	private saveTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(host: HTMLElement, options: BoardOptions) {
		this.options = options;
		this.messages = messagesFor(options.locale, options.messages);
		this.store = new BoardStore(
			options.data ? readBoard(options.data) : emptyBoard(),
			options.background ?? "dots",
			(origin) => this.changed(origin),
		);
		this.root = document.createElement("div");
		this.root.tabIndex = -1;
		this.surface = document.createElement("div");
		this.surface.className = "yb-surface";
		this.scene.className = "yb-scene";
		this.live.className = "yb-live";
		this.surface.append(this.scene, this.live);
		this.root.append(this.surface);
		this.applyRoot();
		host.append(this.root);
		this.chrome = new Chrome(this);
		this.input = new Input(this);

		const resize = new ResizeObserver(() => this.measure());
		resize.observe(this.root);
		this.cleanups.push(() => resize.disconnect());
		const scheme = matchMedia("(prefers-color-scheme: dark)");
		this.on(scheme, "change", () => this.redraw());
		this.on(document, "copy", (e) => this.onCopy(e as ClipboardEvent, false));
		this.on(document, "cut", (e) => this.onCopy(e as ClipboardEvent, true));
		this.on(document, "paste", (e) => this.onPaste(e as ClipboardEvent));
		this.on(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden") {
				this.endEdit();
				this.saveNow();
			}
		});
		if (window.visualViewport)
			this.on(window.visualViewport, "resize", () => this.revealEditor());
		this.measure();
		void this.start();
	}

	private on(target: EventTarget, type: string, listener: (e: Event) => void) {
		target.addEventListener(type, listener);
		this.cleanups.push(() => target.removeEventListener(type, listener));
	}

	private async start() {
		const key = this.options.storageKey;
		if (key) {
			const saved = await loadSaved(key).catch(() => undefined);
			if (this.destroyed) return;
			if (saved && this.store.revision === 0) {
				this.loading = true;
				this.store.reset(readBoard(saved));
				this.loading = false;
				this.placed = false;
				this.place();
			}
		}
		this.options.onReady?.(this);
	}

	private applyRoot() {
		this.root.className = `yb${this.options.className ? ` ${this.options.className}` : ""}`;
		this.root.dataset.theme = this.options.theme ?? "auto";
		this.root.setAttribute("role", "application");
		this.root.setAttribute("aria-label", this.messages.board);
	}

	/* ------------------------------ options ------------------------------ */

	get settings(): Readonly<BoardOptions> {
		return this.options;
	}
	get readOnly() {
		return this.options.readOnly ?? false;
	}
	get dark() {
		const theme = this.options.theme ?? "auto";
		return theme === "auto"
			? matchMedia("(prefers-color-scheme: dark)").matches
			: theme === "dark";
	}

	update(options: BoardUpdate) {
		this.endEdit();
		const { data, storageKey } = this.options;
		this.options = { ...this.options, ...options, data, storageKey };
		this.messages = messagesFor(this.options.locale, this.options.messages);
		if (this.readOnly) {
			this.store.select([]);
			this.tool = "select";
		}
		this.applyRoot();
		this.chrome.build();
		this.redraw();
	}

	/* ------------------------------ document ----------------------------- */

	private changed(origin: ChangeOrigin | null) {
		this.redraw();
		if (!origin) return;
		if (this.options.storageKey && !this.loading) {
			clearTimeout(this.saveTimer);
			this.saveTimer = setTimeout(() => this.saveNow(), 400);
		}
		this.options.onChange?.({ revision: this.store.revision, origin }, this);
	}

	private saveNow() {
		if (this.saveTimer === undefined) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = undefined;
		const key = this.options.storageKey;
		if (key)
			save(key, this.store.data).catch((error) =>
				this.fail(this.messages.saveFailed, error),
			);
	}

	fail(message: string, error: unknown) {
		if (this.destroyed) return;
		this.chrome.toast(message);
		this.options.onError?.(error);
	}

	get revision() {
		return this.store.revision;
	}
	getData(): BoardData {
		this.endEdit();
		return this.store.data;
	}
	setData(data: BoardData | null) {
		this.closeEditor();
		this.store.reset(data ? readBoard(data) : emptyBoard());
		this.placed = false;
		this.place();
	}
	isEmpty() {
		return this.store.elements.length === 0;
	}
	insert(elements: readonly BoardElement[]): string[] {
		this.endEdit();
		const known = readBoard({ elements }).elements.map((el) =>
			this.store.lookup(el.id) ? { ...el, id: newId() } : el,
		);
		this.store.commit([...this.store.elements, ...known]);
		return known.map((el) => el.id);
	}
	getSelection() {
		return [...this.store.selection];
	}
	setSelection(ids: readonly string[]) {
		this.endEdit();
		this.store.select(ids);
	}
	undo() {
		const { revision, pending } = this.store;
		this.endEdit();
		// Dropping a text that is still empty was all there was to undo.
		if (pending && revision === this.store.revision) return;
		this.store.undo();
	}
	redo() {
		this.endEdit();
		this.store.redo();
	}

	/** Change the selected elements as one undo step. */
	restyle(change: (el: BoardElement) => BoardElement) {
		this.endEdit();
		this.store.commit(
			this.store.patch((el) => {
				const next = change(el);
				return isTextual(next) ? fitText(next) : next;
			}),
		);
	}
	removeSelected() {
		this.endEdit();
		if (this.store.selection.size)
			this.store.commit(
				removeElements(this.store.elements, this.store.selection),
			);
	}
	duplicateSelected() {
		this.endEdit();
		this.placeCopies(cloneElements(this.store.selected, this.store.lookup), 24);
	}
	private placeCopies(copies: BoardElement[], offset: number) {
		if (!copies.length) return;
		const moved = copies.map((el) => translate(el, offset, offset));
		this.store.commit([...this.store.elements, ...moved]);
		this.store.select(moved.map((el) => el.id));
	}
	order(order: Order) {
		this.endEdit();
		this.store.commit(
			reorder(this.store.elements, this.store.selection, order),
		);
	}
	selectAll() {
		this.endEdit();
		this.setTool("select");
		this.store.select(this.store.elements.map((el) => el.id));
	}

	/* ------------------------------- tools -------------------------------- */

	/** Whether the host offers this group of tools. */
	offers(tool: BoardTool) {
		return (this.options.tools ?? BOARD_TOOLS).includes(tool);
	}

	getTool() {
		return this.tool;
	}
	setTool(tool: PointerTool) {
		if (this.readOnly || tool === this.tool) return;
		this.endEdit();
		this.tool = tool;
		this.store.select([]);
		this.overlay = {};
		this.redraw();
	}
	setPen(tool: InkTool, style: { color?: BoardColor; size?: number }) {
		if (style.color !== undefined) this.pens[tool].color = style.color;
		if (style.size !== undefined) this.pens[tool].size = style.size;
		this.redraw();
	}

	/** The middle of the visible board, moved on if something is there already. */
	private spot(w: number, h: number): Point {
		const center = this.toBoard({ x: this.width / 2, y: this.height / 2 });
		const at = { x: center.x - w / 2, y: center.y - h / 2 };
		const taken = () =>
			this.store.elements.some(
				(el) => el.type !== "line" && distance(el, at) < 6,
			);
		for (let i = 0; i < 40 && taken(); i++) {
			at.x += 20;
			at.y += 20;
		}
		return at;
	}

	private add(el: BoardElement) {
		this.setTool("select");
		this.endEdit();
		this.pops.set(el.id, performance.now());
		this.store.commit([...this.store.elements, el]);
		this.store.select([el.id]);
		this.focus();
	}

	/** New elements keep a handy size on screen at any zoom. */
	private get unit() {
		return 1 / Math.min(2, Math.max(0.25, this.camera.z));
	}

	addSticky(fill: BoardColor) {
		const size = 190 * this.unit;
		this.add({
			id: newId(),
			type: "sticky",
			...this.spot(size, size),
			w: size,
			h: size,
			text: "",
			fontSize: 20 * this.unit,
			fill,
		});
	}
	addShape(kind: ShapeKind) {
		const flat = ["rounded", "rect", "parallelogram", "arrow", "bubble"];
		const w = (flat.includes(kind) ? 180 : 150) * this.unit;
		const h = (flat.includes(kind) ? 110 : 150) * this.unit;
		this.add({
			id: newId(),
			type: "shape",
			kind,
			...this.spot(w, h),
			w,
			h,
			text: "",
			fontSize: 17 * this.unit,
			fill: "#d9ebff",
			stroke: ACCENT,
			strokeWidth: 2,
		});
	}
	addLine(route: LineElement["route"], arrowEnd: boolean) {
		const w = 180 * this.unit;
		const h = route === "curved" ? 90 * this.unit : 0;
		const at = this.spot(w, h);
		this.add({
			id: newId(),
			type: "line",
			a: { x: at.x, y: at.y + h },
			b: { x: at.x + w, y: at.y },
			route,
			color: "auto",
			strokeWidth: 2.5,
			...(arrowEnd ? { arrowEnd } : {}),
		});
	}
	addText(at?: Point) {
		const fontSize = 20 * this.unit;
		const fresh = fitText({
			id: newId(),
			type: "text",
			x: 0,
			y: 0,
			w: 1,
			h: 1,
			text: "",
			fontSize,
		});
		const spot = at
			? { x: at.x, y: at.y - fresh.h / 2 }
			: this.spot(60 * this.unit, fresh.h);
		this.setTool("select");
		this.endEdit();
		this.store.preview([...this.store.elements, { ...fresh, ...spot }]);
		this.store.select([fresh.id]);
		this.edit(fresh.id, true);
	}
	async addImages(files: readonly File[], at?: Point) {
		const pictures = files.filter((file) => file.type.startsWith("image/"));
		const results = await Promise.allSettled(
			pictures.map((file) => storeImage(file, this.options.uploadImage)),
		);
		if (this.destroyed) return;
		const added: BoardElement[] = [];
		for (const [index, result] of results.entries()) {
			if (result.status === "rejected") {
				this.fail(this.messages.imageFailed, result.reason);
				continue;
			}
			const { src, w, h } = result.value;
			const scale = Math.min(1, 320 / Math.max(w, h)) * this.unit;
			const size = { w: w * scale, h: h * scale };
			const shift = added.length * 24 * this.unit;
			const spot = at
				? { x: at.x - size.w / 2, y: at.y - size.h / 2 }
				: this.spot(size.w, size.h);
			added.push({
				id: newId(),
				type: "image",
				x: spot.x + shift,
				y: spot.y + shift,
				...size,
				src,
				alt: pictures[index].name.replace(/\.\w+$/, ""),
			});
		}
		if (!added.length) return;
		this.setTool("select");
		this.endEdit();
		for (const el of added) this.pops.set(el.id, performance.now());
		this.store.commit([...this.store.elements, ...added]);
		this.store.select(added.map((el) => el.id));
	}

	/* ----------------------------- clipboard ------------------------------ */

	private get owns() {
		const active = document.activeElement;
		return this.root.contains(active) && !active?.matches("input, textarea");
	}
	get canPaste() {
		return clipboard !== null;
	}
	copySelected() {
		const elements = this.store.selected;
		if (!elements.length) return null;
		clipboard = {
			text: elements
				.filter(isTextual)
				.map((el) => el.text)
				.filter(Boolean)
				.join("\n"),
			elements: cloneElements(elements, this.store.lookup),
		};
		return clipboard;
	}
	cutSelected() {
		if (this.copySelected()) this.removeSelected();
	}
	pasteCopied(elements = clipboard?.elements, at?: Point) {
		if (this.readOnly || !elements?.length) return;
		this.endEdit();
		this.setTool("select");
		const copies = cloneElements(elements, () => undefined);
		const box = boundsOfAll(copies);
		if (!box) return;
		const center = centerOf(box);
		const visible = this.visible();
		const to = at ?? (contains(visible, center) ? null : centerOf(visible));
		this.placeCopies(
			to
				? copies.map((el) => translate(el, to.x - center.x, to.y - center.y))
				: copies,
			to ? 0 : 24,
		);
	}
	private onCopy(e: ClipboardEvent, cut: boolean) {
		if (!this.owns || !e.clipboardData) return;
		const copied = this.copySelected();
		if (!copied) return;
		e.preventDefault();
		e.clipboardData.setData("text/plain", copied.text);
		e.clipboardData.setData(
			CLIPBOARD_TYPE,
			JSON.stringify({ elements: copied.elements }),
		);
		if (cut && !this.readOnly) this.removeSelected();
	}
	private onPaste(e: ClipboardEvent) {
		if (!this.owns || !e.clipboardData || this.readOnly) return;
		e.preventDefault();
		const own = e.clipboardData.getData(CLIPBOARD_TYPE);
		if (own) {
			try {
				this.pasteCopied([...readBoard(JSON.parse(own)).elements]);
			} catch {
				// Not ours after all.
			}
			return;
		}
		const files = [...e.clipboardData.files];
		if (files.length) {
			void this.addImages(files);
			return;
		}
		const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
		if (!text.trim()) return;
		const fontSize = 20 * this.unit;
		const base = {
			id: newId(),
			type: "text" as const,
			x: 0,
			y: 0,
			w: 420 * this.unit,
			h: 1,
			text: text.slice(0, 20000),
			fontSize,
		};
		const free = fitText(base);
		const el = free.w > base.w ? fitText({ ...base, wrap: true }) : free;
		this.add({ ...el, ...this.spot(el.w, el.h) });
	}

	/* ------------------------------- camera ------------------------------- */

	get viewMatrix(): Matrix {
		const { x, y, z } = this.camera;
		return [z, 0, 0, z, x, y];
	}
	toBoard = (p: Point): Point => ({
		x: (p.x - this.camera.x) / this.camera.z,
		y: (p.y - this.camera.y) / this.camera.z,
	});
	toScreen = (p: Point): Point => ({
		x: p.x * this.camera.z + this.camera.x,
		y: p.y * this.camera.z + this.camera.y,
	});
	/** The visible part of the board. */
	visible(): Rect {
		const at = this.toBoard({ x: 0, y: 0 });
		return {
			...at,
			w: this.width / this.camera.z,
			h: this.height / this.camera.z,
		};
	}

	stopMotion() {
		this.flight = null;
		this.glide = null;
	}
	moveCamera(camera: Camera) {
		this.placed = true;
		this.camera = camera;
		this.cameraMoved = true;
		this.request();
	}
	pan(dx: number, dy: number) {
		this.moveCamera({
			...this.camera,
			x: this.camera.x + dx,
			y: this.camera.y + dy,
		});
	}
	/** Keep panning after a flick. */
	coast(vx: number, vy: number) {
		if (Math.hypot(vx, vy) < 0.15 || reducedMotion()) return;
		this.glide = { vx, vy, last: performance.now() };
		this.redraw();
	}
	zoomedAt(at: Point, zoom: number): Camera {
		const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
		const board = this.toBoard(at);
		return { x: at.x - board.x * z, y: at.y - board.y * z, z };
	}
	zoomAt(at: Point, zoom: number) {
		this.stopMotion();
		this.moveCamera(this.zoomedAt(at, zoom));
	}
	flyTo(to: Camera) {
		this.stopMotion();
		if (reducedMotion()) return this.moveCamera(to);
		this.flight = { from: this.camera, to, start: performance.now() };
		this.redraw();
	}
	getZoom() {
		return (this.flight?.to ?? this.camera).z;
	}
	setZoom(zoom: number) {
		this.flyTo(this.zoomedAt({ x: this.width / 2, y: this.height / 2 }, zoom));
	}
	private fitCamera(limit: number): Camera {
		const box = boundsOfAll(this.store.elements, this.store.lookup, true);
		if (!box) return { x: this.width / 2, y: this.height / 2, z: 1 };
		// The bars at the top and bottom cover part of the board.
		const side = Math.min(48, this.width * 0.06);
		const top = this.readOnly ? side : 64;
		const bottom = this.readOnly ? side : 96;
		const w = Math.max(40, this.width - side * 2);
		const h = Math.max(40, this.height - top - bottom);
		const z = Math.min(
			limit,
			Math.max(MIN_ZOOM, Math.min(w / box.w, h / box.h)),
		);
		const center = centerOf(box);
		return {
			x: this.width / 2 - center.x * z,
			y: top + h / 2 - center.y * z,
			z,
		};
	}
	zoomToFit() {
		this.flyTo(this.fitCamera(2));
	}
	/** Show the content once the size of the board is known. */
	private place() {
		if (this.placed || !this.width || !this.height) return;
		this.stopMotion();
		this.moveCamera(this.fitCamera(1));
	}

	private measure() {
		const width = this.root.clientWidth;
		const height = this.root.clientHeight;
		const ratio = Math.min(3, window.devicePixelRatio || 1);
		if (width === this.width && height === this.height && ratio === this.ratio)
			return;
		this.width = width;
		this.height = height;
		this.ratio = ratio;
		for (const canvas of [this.scene, this.live]) {
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
		}
		this.place();
		// Resizing clears a canvas; draw before the browser shows it empty.
		this.sceneDirty = true;
		this.draw();
	}

	/* ------------------------------ selection ----------------------------- */

	/** The box around the selection, turned with a single element. */
	frame(): (Rect & { rotation: number }) | null {
		const selected = this.store.selected;
		if (!selected.length) return null;
		if (selected.length === 1 && selected[0].type !== "line") {
			const { x, y, w, h, rotation = 0 } = selected[0];
			return { x, y, w, h, rotation };
		}
		const box = boundsOfAll(selected, this.store.lookup);
		return box && { ...box, rotation: 0 };
	}

	/** Handles of the selection, in screen pixels. */
	grips(): Grip[] {
		if (this.readOnly || this.editor) return [];
		const selected = this.store.selected;
		const only = selected.length === 1 ? selected[0] : null;
		if (only?.type === "line") {
			const s = lineShape(only, this.store.lookup);
			return [
				{ kind: "end", end: "a", at: this.toScreen(s.a) },
				{ kind: "end", end: "b", at: this.toScreen(s.b) },
			];
		}
		const frame = this.frame();
		if (!frame) return [];
		const z = this.camera.z;
		const center = this.toScreen(centerOf(frame));
		const hw = (frame.w * z) / 2 + 4;
		const hh = (frame.h * z) / 2 + 4;
		const at = (x: number, y: number) =>
			rotatePoint({ x: center.x + x, y: center.y + y }, center, frame.rotation);
		const grips: Grip[] = [];
		if (only && only.type !== "ink")
			for (const side of [0, 1, 2, 3] as const)
				grips.push({
					kind: "connect",
					side,
					at: at(
						side === 1 ? hw + 20 : side === 3 ? -hw - 20 : 0,
						side === 0 ? -hh - 20 : side === 2 ? hh + 20 : 0,
					),
				});
		grips.push({ kind: "rotate", at: at(hw + 16, hh + 16) });
		const sides = only && (only.type === "shape" || only.type === "sticky");
		if ((sides || only?.type === "text") && hh > 14)
			for (const x of [-1, 1] as const)
				grips.push({ kind: "resize", handle: { x, y: 0 }, at: at(x * hw, 0) });
		if (sides && hw > 24)
			for (const y of [-1, 1] as const)
				grips.push({ kind: "resize", handle: { x: 0, y }, at: at(0, y * hh) });
		for (const x of [-1, 1] as const)
			for (const y of [-1, 1] as const)
				grips.push({
					kind: "resize",
					handle: { x, y },
					at: at(x * hw, y * hh),
				});
		return grips;
	}

	/* ---------------------------- text editing ---------------------------- */

	get editing() {
		return this.editor?.id ?? null;
	}

	edit(id: string, fresh = false) {
		const el = this.store.lookup(id);
		if (this.readOnly || !el || !isTextual(el)) return;
		if (this.editor?.id === id) return;
		this.endEdit();
		const field = document.createElement("textarea");
		field.className = "yb-field";
		field.value = el.text;
		field.rows = 1;
		field.setAttribute("aria-label", this.messages.actions.edit);
		this.editor = { id, field, fresh };
		field.addEventListener("input", () => this.typed());
		field.addEventListener("blur", () => {
			// Switching to another app and back keeps the text open.
			if (document.hasFocus()) this.endEdit();
		});
		field.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.isComposing) return;
			if (
				e.key === "Escape" ||
				(e.key === "Enter" && (e.metaKey || e.ctrlKey))
			) {
				e.preventDefault();
				this.endEdit();
				this.focus();
			}
		});
		this.surface.append(field);
		this.placeEditor();
		field.focus({ preventScroll: true });
		field.setSelectionRange(field.value.length, field.value.length);
		this.revealEditor();
		this.redraw();
	}

	private typed() {
		const { editor } = this;
		const el = editor && this.store.lookup(editor.id);
		if (!editor || !el || !isTextual(el)) return;
		const next = keepTop(el, fitText({ ...el, text: editor.field.value }));
		this.store.preview(this.store.patch(() => next, new Set([el.id])));
		this.placeEditor();
		this.revealEditor();
	}

	/** Lay the text field exactly over the text it replaces. */
	private placeEditor() {
		const { editor } = this;
		const el = editor && this.store.lookup(editor.id);
		if (!editor || !el || !isTextual(el)) return;
		const layout = layoutText(el);
		const { field } = editor;
		const z = this.camera.z;
		// iOS zooms the page into fields with letters under 16px: use larger
		// ones and scale them down.
		const up = Math.max(1, 16 / layout.fontSize);
		const free = el.type === "text" && !el.wrap;
		const align = el.align ?? (el.type === "shape" ? "center" : "left");
		const center = this.toScreen(centerOf(el));
		const color = resolveColor(textColorOf(el), this.colors);
		Object.assign(field.style, {
			width: `${(layout.area.w + (free ? 4 : 0)) * up}px`,
			height: `${layout.height * up}px`,
			fontSize: `${layout.fontSize * up}px`,
			lineHeight: String(LINE_HEIGHT),
			fontFamily: FONT_FAMILY,
			fontWeight: el.bold ? "600" : "400",
			textAlign: align,
			whiteSpace: free ? "pre" : "pre-wrap",
			color,
			caretColor: el.type === "text" ? "" : color,
			transform: `translate(${center.x}px, ${center.y}px) rotate(${el.rotation ?? 0}deg) scale(${z / up}) translate(${(layout.area.x - el.w / 2) * up}px, ${(layout.top - el.h / 2) * up}px)`,
		});
	}

	/** Keep the text above the on-screen keyboard. */
	private revealEditor() {
		const el = this.editor && this.store.lookup(this.editor.id);
		if (!el) return;
		const area = this.root.getBoundingClientRect();
		const viewport = window.visualViewport;
		const bottom = viewport
			? Math.min(area.bottom, viewport.offsetTop + viewport.height)
			: area.bottom;
		const room = bottom - area.top;
		const box = boundsOf(el, this.store.lookup);
		const top = this.toScreen(box).y;
		const end = top + box.h * this.camera.z;
		const limit = room - (room < area.height - 80 ? 16 : 0);
		const margin = Math.min(72, room * 0.15);
		if (end > limit) this.pan(0, Math.max(limit - end - 8, margin - top));
		else if (top < 0) this.pan(0, margin - top);
	}

	private closeEditor() {
		const { editor } = this;
		if (!editor) return null;
		// First: removing a focused field fires `blur`, which comes back here.
		this.editor = null;
		editor.field.remove();
		return editor;
	}

	endEdit() {
		const editor = this.closeEditor();
		if (!editor) return;
		const el = this.store.lookup(editor.id);
		if (el?.type === "text" && !el.text.trim()) {
			if (editor.fresh) this.store.cancel();
			else
				this.store.commit(
					removeElements(this.store.elements, new Set([el.id])),
				);
		} else this.store.commit();
		this.redraw();
	}

	/* ------------------------------- drawing ------------------------------ */

	private get colors() {
		return this.dark
			? { ink: "#ffffff", paper: "#1c1c1e" }
			: { ink: "#1c1c1e", paper: "#ffffff" };
	}

	/** Draw again with the next frame. */
	redraw() {
		this.sceneDirty = true;
		this.request();
	}
	/** Only what lies on top changed: the stroke in progress, a cursor. */
	redrawOverlay() {
		this.request();
	}
	private request() {
		if (this.destroyed || this.frameRequest) return;
		this.frameRequest = requestAnimationFrame(() => {
			this.frameRequest = 0;
			this.draw();
		});
	}

	private animate(now: number): boolean {
		if (this.flight) {
			const { from, to, start } = this.flight;
			const t = Math.min(1, (now - start) / 320);
			const k = easeOut(t);
			const z = from.z * (to.z / from.z) ** k;
			// Zoom about a fixed point, so the way there is a straight line.
			const share = from.z === to.z ? k : (z - from.z) / (to.z - from.z);
			this.camera = {
				x: from.x + (to.x - from.x) * share,
				y: from.y + (to.y - from.y) * share,
				z,
			};
			this.placed = true;
			if (t === 1) {
				this.camera = to;
				this.flight = null;
			}
			this.cameraMoved = true;
		}
		if (this.glide) {
			const step = Math.min(40, now - this.glide.last);
			this.camera = {
				...this.camera,
				x: this.camera.x + this.glide.vx * step,
				y: this.camera.y + this.glide.vy * step,
			};
			const slow = 0.996 ** step;
			this.glide = {
				vx: this.glide.vx * slow,
				vy: this.glide.vy * slow,
				last: now,
			};
			if (Math.hypot(this.glide.vx, this.glide.vy) < 0.02) this.glide = null;
			this.cameraMoved = true;
		}
		for (const [id, start] of this.pops)
			if (now - start > 420) {
				this.pops.delete(id);
				this.sceneDirty = true;
			}
		return this.flight !== null || this.glide !== null || this.pops.size > 0;
	}

	private draw() {
		if (this.destroyed || !this.width || !this.height) return;
		const more = this.animate(performance.now());
		if (this.sceneDirty || this.cameraMoved) {
			if (this.sceneDirty || !this.shiftScene()) {
				this.sceneDirty = this.cameraMoved = false;
				this.scene.style.transform = "";
				this.drawScene();
			}
			this.drawBackground();
			this.placeEditor();
		}
		this.drawLive();
		this.chrome.refresh();
		if (this.pops.size) this.sceneDirty = true;
		if (more) this.request();
	}

	/**
	 * On a crowded board, move the finished drawing along with the camera and
	 * draw it properly a few times a second and when the movement ends.
	 */
	private shiftScene(): boolean {
		const { camera, at, count } = this.drawn;
		const wait = 120 - (performance.now() - at);
		if (count <= CROWDED || wait <= 0) return false;
		const scale = this.camera.z / camera.z;
		const x = this.camera.x - camera.x * scale;
		const y = this.camera.y - camera.y * scale;
		this.scene.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
		clearTimeout(this.catchUp);
		this.catchUp = setTimeout(() => this.request(), wait);
		return true;
	}

	private context(canvas: HTMLCanvasElement): DrawContext | null {
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		const { x, y, z } = this.camera;
		const r = this.ratio;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		return {
			ctx,
			images: this.images,
			dark: this.dark,
			view: [z * r, 0, 0, z * r, x * r, y * r],
			...this.colors,
		};
	}

	private drawScene() {
		const d = this.context(this.scene);
		if (!d) return;
		const visible = this.visible();
		const now = performance.now();
		const { lookup } = this.store;
		this.drawn = { camera: this.camera, at: now, count: 0 };
		for (const el of this.store.elements) {
			const box = inflate(boundsOf(el, lookup), bleedOf(el));
			if (!intersects(box, visible)) continue;
			this.drawn.count++;
			const text = el.id !== this.editor?.id;
			const since = this.pops.get(el.id);
			if (since !== undefined) {
				const t = (now - since) / 420;
				if (t < 1 && !reducedMotion()) {
					const scale = 0.82 + 0.18 * spring(t);
					const c = centerOf(box);
					const [z, , , , x, y] = d.view;
					drawElement(
						{
							...d,
							view: [
								z * scale,
								0,
								0,
								z * scale,
								x + c.x * z * (1 - scale),
								y + c.y * z * (1 - scale),
							],
						},
						el,
						lookup,
						text,
					);
					continue;
				}
			}
			if (this.erasing.has(el.id)) {
				drawElement({ ...d, fade: 0.25 }, el, lookup, text);
				continue;
			}
			drawElement(d, el, lookup, text);
		}
	}

	/** The pattern is a CSS background: the browser repeats it for free. */
	private drawBackground() {
		const { x, y, z } = this.camera;
		let step = 24 * z;
		while (step < 17) step *= 2;
		while (step > 46) step /= 2;
		const { style, dataset } = this.surface;
		dataset.background = this.store.background;
		style.setProperty("--yb-step", `${step}px`);
		style.backgroundPosition = `${x - step / 2}px ${y - step / 2}px`;
	}

	private drawLive() {
		const d = this.context(this.live);
		if (!d) return;
		const { ctx } = d;
		const { overlay } = this;
		if (overlay.ink) {
			const scale = 1 / (overlay.inkUnit ?? 1);
			applyMatrix(ctx, d.view, [scale, 0, 0, scale, 0, 0]);
			drawPrimitive(d, overlay.ink);
		}
		// Against the board below, as the finished stroke will be.
		this.live.style.mixBlendMode =
			overlay.ink?.multiply && !d.dark ? "multiply" : "";

		ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
		ctx.lineJoin = "round";
		ctx.setLineDash([]);
		if (!this.readOnly) this.drawSelection(ctx);

		if (overlay.guides) {
			ctx.strokeStyle = GUIDE;
			ctx.lineWidth = 1;
			ctx.beginPath();
			for (const g of overlay.guides) {
				const a = this.toScreen(
					g.axis === "x" ? { x: g.at, y: g.from } : { x: g.from, y: g.at },
				);
				const b = this.toScreen(
					g.axis === "x" ? { x: g.at, y: g.to } : { x: g.to, y: g.at },
				);
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x, b.y);
			}
			ctx.stroke();
		}
		if (overlay.attach) {
			const target = this.store.lookup(overlay.attach.id);
			if (target && target.type !== "line") {
				this.outline(ctx, target);
				const { at } = sideAnchor(target, overlay.attach.side, 0);
				this.dot(ctx, this.toScreen(at), 6, ACCENT);
			}
		}
		if (overlay.marquee) {
			const a = this.toScreen(overlay.marquee);
			const w = overlay.marquee.w * this.camera.z;
			const h = overlay.marquee.h * this.camera.z;
			ctx.fillStyle = "rgb(0 122 255 / 0.1)";
			ctx.strokeStyle = "rgb(0 122 255 / 0.6)";
			ctx.lineWidth = 1;
			ctx.beginPath();
			roundedRect(ctx, a.x, a.y, w, h, Math.min(4, w / 2, h / 2));
			ctx.fill();
			ctx.stroke();
		}
		if (overlay.lasso && overlay.lasso.length > 1) {
			ctx.beginPath();
			for (const p of overlay.lasso.map(this.toScreen)) ctx.lineTo(p.x, p.y);
			ctx.fillStyle = "rgb(0 122 255 / 0.07)";
			ctx.fill();
			ctx.strokeStyle = ACCENT;
			ctx.lineWidth = 2;
			ctx.lineCap = "round";
			ctx.setLineDash([1, 6]);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		if (overlay.eraser) {
			ctx.beginPath();
			ctx.arc(overlay.eraser.x, overlay.eraser.y, 9, 0, Math.PI * 2);
			ctx.fillStyle = "rgb(142 142 147 / 0.25)";
			ctx.strokeStyle = "rgb(142 142 147 / 0.9)";
			ctx.lineWidth = 1.5;
			ctx.fill();
			ctx.stroke();
		}
	}

	private dot(
		ctx: CanvasRenderingContext2D,
		at: Point,
		radius: number,
		fill: string,
		ring?: string,
	) {
		ctx.save();
		ctx.beginPath();
		ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
		ctx.fillStyle = fill;
		ctx.shadowColor = "rgb(0 0 0 / 0.28)";
		ctx.shadowBlur = 3 * this.ratio;
		ctx.shadowOffsetY = 0.5 * this.ratio;
		ctx.fill();
		ctx.restore();
		if (!ring) return;
		ctx.strokeStyle = ring;
		ctx.lineWidth = 1.5;
		ctx.stroke();
	}

	private outline(ctx: CanvasRenderingContext2D, el: BoxElement) {
		ctx.strokeStyle = ACCENT;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		for (const p of cornersOf(el).map(this.toScreen)) ctx.lineTo(p.x, p.y);
		ctx.closePath();
		ctx.stroke();
	}

	private drawSelection(ctx: CanvasRenderingContext2D) {
		const selected = this.store.selected;
		if (!selected.length) return;
		const frame = this.frame();
		const single = selected.length === 1;
		if (!single)
			for (const el of selected)
				if (el.type !== "line") {
					ctx.globalAlpha = 0.45;
					this.outline(ctx, el);
					ctx.globalAlpha = 1;
				}
		if (frame && !(single && selected[0].type === "line")) {
			const pad = 4 / this.camera.z;
			ctx.strokeStyle = ACCENT;
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			const box = { ...inflate(frame, pad), rotation: frame.rotation };
			for (const p of cornersOf(box).map(this.toScreen)) ctx.lineTo(p.x, p.y);
			ctx.closePath();
			ctx.stroke();
		}
		for (const grip of this.grips()) {
			// While something moves, only the frame matters.
			if (this.busy && grip.kind !== "end") continue;
			if (grip.kind === "connect") {
				ctx.globalAlpha = 0.85;
				this.dot(ctx, grip.at, 4, ACCENT);
				ctx.globalAlpha = 1;
			} else if (grip.kind === "rotate") {
				this.dot(ctx, grip.at, 9, "#ffffff");
				ctx.strokeStyle = ACCENT;
				ctx.lineWidth = 1.6;
				ctx.lineCap = "round";
				ctx.beginPath();
				// An open circle with an arrow head at its end, on the right.
				const { x, y } = grip.at;
				ctx.arc(x, y, 4.2, Math.PI * 0.35, Math.PI * 1.85);
				ctx.stroke();
				ctx.beginPath();
				ctx.moveTo(x + 4.6, y - 5.2);
				ctx.lineTo(x + 4.2, y - 1.4);
				ctx.lineTo(x + 0.6, y - 2.4);
				ctx.stroke();
			} else if (grip.handle && (!grip.handle.x || !grip.handle.y)) {
				const turn = ((frame?.rotation ?? 0) * Math.PI) / 180;
				ctx.save();
				ctx.translate(grip.at.x, grip.at.y);
				ctx.rotate(turn + (grip.handle.y ? Math.PI / 2 : 0));
				ctx.beginPath();
				roundedRect(ctx, -2.5, -8, 5, 16, 2.5);
				ctx.fillStyle = "#ffffff";
				ctx.shadowColor = "rgb(0 0 0 / 0.28)";
				ctx.shadowBlur = 3 * this.ratio;
				ctx.fill();
				ctx.shadowColor = "transparent";
				ctx.strokeStyle = ACCENT;
				ctx.lineWidth = 1.2;
				ctx.stroke();
				ctx.restore();
			} else this.dot(ctx, grip.at, 6, "#ffffff", ACCENT);
		}
	}

	/* ------------------------------- export ------------------------------- */

	toSvg(options: SvgOptions = {}): string {
		this.endEdit();
		return boardToSvg(this.store.data, { ink: this.colors.ink, ...options });
	}

	async toPng(options: PngOptions = {}): Promise<Blob> {
		this.endEdit();
		const { elements, lookup } = this.store;
		await this.images.settle(
			elements.flatMap((el) => (el.type === "image" ? [el.src] : [])),
		);
		const padding = options.padding ?? 24;
		const box = inflate(
			boundsOfAll(elements, lookup, true) ?? { x: 0, y: 0, w: 320, h: 180 },
			padding,
		);
		// Browsers refuse canvases beyond a certain size; phones first.
		const scale = Math.min(
			options.scale ?? 2,
			8000 / Math.max(box.w, box.h),
			Math.sqrt(16e6 / (box.w * box.h)),
		);
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(box.w * scale));
		canvas.height = Math.max(1, Math.round(box.h * scale));
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("No canvas available");
		const background =
			options.background === undefined ? this.colors.paper : options.background;
		if (background) {
			ctx.fillStyle = background;
			ctx.fillRect(0, 0, canvas.width, canvas.height);
		}
		const context: DrawContext = {
			ctx,
			images: this.images,
			dark: this.dark,
			view: [scale, 0, 0, scale, -box.x * scale, -box.y * scale],
			forExport: true,
			...this.colors,
		};
		for (const el of elements) drawElement(context, el, lookup);
		return new Promise((resolve, reject) =>
			canvas.toBlob(
				(blob) =>
					blob ? resolve(blob) : reject(new Error("The image is too large")),
				"image/png",
			),
		);
	}

	/* ------------------------------ lifecycle ----------------------------- */

	/** Middle of a line on screen, or of the selection's top edge. */
	anchorRect(): Rect | null {
		const selected = this.store.selected;
		if (selected.length === 1 && selected[0].type === "line") {
			const s = lineShape(selected[0], this.store.lookup);
			const points = [s.a, s.b, pointOnLine(s, 0.5)].map(this.toScreen);
			return rectOfPoints(points);
		}
		const frame = this.frame();
		return frame && rectOfPoints(cornersOf(frame).map(this.toScreen));
	}

	focus() {
		this.root.focus({ preventScroll: true });
	}

	destroy() {
		if (this.destroyed) return;
		this.endEdit();
		this.saveNow();
		this.destroyed = true;
		cancelAnimationFrame(this.frameRequest);
		clearTimeout(this.catchUp);
		for (const cleanup of this.cleanups) cleanup();
		this.input.destroy();
		this.chrome.destroy();
		this.root.remove();
	}
}
