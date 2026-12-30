import {
	bleedOf,
	boundsOf,
	boundsOfAll,
	centerOf,
	inflate,
	intersects,
	type Matrix,
	type Point,
	type Rect,
} from "../core/geometry";
import {
	type BoardColor,
	type BoardData,
	type BoardElement,
	emptyBoard,
	type InkTool,
	newId,
	readBoard,
} from "../core/model";
import type { ChangeOrigin } from "../core/store";
import { boardToSvg, type SvgOptions } from "../core/svg";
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
import { newPens, type Pens } from "../ui/tray";
import {
	applyMatrix,
	type DrawContext,
	drawElement,
	drawPrimitive,
	ImageCache,
} from "./canvas";
import { loadSaved, save, storeImage } from "./files";
import { Input } from "./input";
import { type Camera, Scene } from "./scene";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** More visible elements than this are not drawn with every camera move. */
const CROWDED = 500;

const reducedMotion = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** Overshoots a little, then settles. */
const spring = (t: number) => 1 - Math.exp(-6 * t) * Math.cos(9 * t) * (1 - t);

export class BoardView extends Scene implements Board {
	readonly root: HTMLElement;
	readonly surface: HTMLElement;
	readonly chrome: Chrome;
	camera: Camera = { x: 0, y: 0, z: 1 };
	readonly pens: Pens = newPens();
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
	private placed = false;
	private destroyed = false;
	/** The saved board is being put in place: nothing new to save. */
	private loading = false;
	private readonly cleanups: (() => void)[] = [];
	private readonly pops = new Map<string, number>();
	private flight: { from: Camera; to: Camera; start: number } | null = null;
	private glide: { vx: number; vy: number; last: number } | null = null;
	private saveTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(host: HTMLElement, options: BoardOptions) {
		super(
			options.data ? readBoard(options.data) : emptyBoard(),
			options.background ?? "dots",
		);
		this.options = options;
		this.messages = messagesFor(options.locale, options.messages);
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

	protected changed(origin: ChangeOrigin | null) {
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

	at(e: { clientX: number; clientY: number }): Point {
		const box = this.root.getBoundingClientRect();
		return { x: e.clientX - box.left, y: e.clientY - box.top };
	}
	protected readonly shapeFill = "#d9ebff";
	arrange() {
		this.setTool("select");
	}
	protected get owns() {
		const active = document.activeElement;
		return this.root.contains(active) && !active?.matches("input, textarea");
	}
	protected get gone() {
		return this.destroyed;
	}
	protected storePicture(file: File) {
		return storeImage(file, this.options.uploadImage);
	}
	protected appear(ids: readonly string[]) {
		for (const id of ids) this.pops.set(id, performance.now());
	}
	protected get unit() {
		return 1 / Math.min(2, Math.max(0.25, this.camera.z));
	}

	/* ------------------------------- camera ------------------------------- */

	get viewMatrix(): Matrix {
		const { x, y, z } = this.camera;
		return [z, 0, 0, z, x, y];
	}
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

	/** Keep the text above the on-screen keyboard. */
	protected revealEditor() {
		const el = this.editing && this.store.lookup(this.editing);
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

	/* ------------------------------- drawing ------------------------------ */

	protected get colors() {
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
			const text = el.id !== this.editing;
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
		this.drawOverlay(ctx);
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
