/**
 * What a board and the page of a document have in common, once something lies
 * on them: selecting, adding, copying, writing in it, and how all of that looks.
 * Where it is stored and what moves the view is up to the two.
 */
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
	boundsOfAll,
	centerOf,
	contains,
	cornersOf,
	distance,
	inflate,
	lineShape,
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
	isTextual,
	type LineElement,
	newId,
	readBoard,
	type ShapeKind,
	type Side,
} from "../core/model";
import { type PathPrimitive, textColorOf } from "../core/paint";
import { BoardStore, type ChangeOrigin } from "../core/store";
import { FONT_FAMILY, fitText, LINE_HEIGHT, layoutText } from "../core/text";
import type { Messages } from "../locale";
import type { BoardTool, PointerTool } from "../options";
import type { Pens } from "../ui/tray";
import { resolveColor, roundedRect } from "./canvas";
import type { StoredImage } from "./files";

export interface Camera {
	/** Screen position of the board's origin. */
	x: number;
	y: number;
	z: number;
}

const ACCENT = "#007aff";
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

export abstract class Scene {
	readonly store: BoardStore;
	overlay: Overlay = {};
	/** A drag is under way: the bar over the selection hides. */
	busy = false;
	abstract messages: Messages;
	abstract camera: Camera;
	abstract readonly pens: Pens;
	/** Strokes under the eraser, removed when it is lifted. */
	erasing: ReadonlySet<string> = new Set();
	/** What takes the presses; the text field is put into it. */
	abstract readonly surface: HTMLElement;
	/** Pixels of the canvas to one of the screen. */
	protected ratio = 1;
	private writing: {
		id: string;
		field: HTMLTextAreaElement;
		fresh: boolean;
	} | null = null;

	constructor(data: BoardData, background: BoardData["background"]) {
		this.store = new BoardStore(data, background ?? "none", (origin) =>
			this.changed(origin),
		);
	}

	abstract get readOnly(): boolean;
	/** What the color "auto" is, and what is behind. */
	protected abstract get colors(): { ink: string; paper: string };
	/** The document, or only what is selected or shown of it (null). */
	protected abstract changed(origin: ChangeOrigin | null): void;
	/** Draw again with the next frame. */
	abstract redraw(): void;
	/** Only what lies on top changed: the stroke in progress, a cursor. */
	abstract redrawOverlay(): void;
	abstract focus(): void;
	abstract getTool(): PointerTool;
	/** Where a press is, in pixels of the screen. */
	abstract at(e: { clientX: number; clientY: number }): Point;
	/** The part that one sees. */
	abstract visible(): Rect;
	/** From drawing to what elements are arranged with. */
	abstract arrange(): void;
	abstract offers(tool: BoardTool): boolean;
	/** Tell the user, and the host. */
	abstract fail(message: string, error: unknown): void;
	/** It has the focus, and not a field in it. */
	protected abstract get owns(): boolean;
	/** Keep the text above the on-screen keyboard. */
	protected abstract revealEditor(): void;
	/** These were just added. */
	protected abstract appear(ids: readonly string[]): void;
	/** Where a picture is kept, and how large it is. */
	protected abstract storePicture(file: File): Promise<StoredImage>;
	/** Of a new shape. */
	protected abstract readonly shapeFill: BoardColor;
	/** Nobody is there any more to add something for. */
	protected abstract get gone(): boolean;
	/** New elements keep a handy size on screen at any zoom. */
	protected abstract get unit(): number;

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
	protected placeCopies(copies: BoardElement[], offset: number) {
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
	/** The middle of the visible board, moved on if something is there already. */
	protected spot(w: number, h: number): Point {
		const center = centerOf(this.visible());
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

	protected add(el: BoardElement) {
		this.arrange();
		this.endEdit();
		this.store.commit([...this.store.elements, el]);
		this.store.select([el.id]);
		this.appear([el.id]);
		this.focus();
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
			fill: this.shapeFill,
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
		this.arrange();
		this.endEdit();
		this.store.preview([...this.store.elements, { ...fresh, ...spot }]);
		this.store.select([fresh.id]);
		this.edit(fresh.id, true);
	}
	async addImages(files: readonly File[], at?: Point) {
		const pictures = files.filter((file) => file.type.startsWith("image/"));
		const results = await Promise.allSettled(
			pictures.map((file) => this.storePicture(file)),
		);
		if (this.gone) return;
		const added: BoardElement[] = [];
		const late: [string, Promise<string>][] = [];
		for (const [index, result] of results.entries()) {
			if (result.status === "rejected") {
				this.fail(this.messages.imageFailed, result.reason);
				continue;
			}
			const { src, w, h, later } = result.value;
			const scale = Math.min(1, 320 / Math.max(w, h)) * this.unit;
			const size = { w: w * scale, h: h * scale };
			const shift = added.length * 24 * this.unit;
			const spot = at
				? { x: at.x - size.w / 2, y: at.y - size.h / 2 }
				: this.spot(size.w, size.h);
			const id = newId();
			if (later) late.push([id, later]);
			added.push({
				id,
				type: "image",
				x: spot.x + shift,
				y: spot.y + shift,
				...size,
				src,
				alt: pictures[index].name.replace(/\.\w+$/, ""),
			});
		}
		if (!added.length) return;
		this.arrange();
		this.endEdit();
		this.store.commit([...this.store.elements, ...added]);
		this.store.select(added.map((el) => el.id));
		this.appear(added.map((el) => el.id));
		for (const [id, src] of late) this.follow(id, src);
	}

	/** A picture that is shown already gets its address later. */
	protected follow(_id: string, _later: Promise<string>) {}

	/* ----------------------------- clipboard ------------------------------ */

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
		this.arrange();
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
	protected onCopy(e: ClipboardEvent, cut: boolean) {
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
	protected onPaste(e: ClipboardEvent) {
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

	toBoard = (p: Point): Point => ({
		x: (p.x - this.camera.x) / this.camera.z,
		y: (p.y - this.camera.y) / this.camera.z,
	});
	toScreen = (p: Point): Point => ({
		x: p.x * this.camera.z + this.camera.x,
		y: p.y * this.camera.z + this.camera.y,
	});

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
		if (this.readOnly || this.writing) return [];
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

	/* ---------------------------- text editing ---------------------------- */

	get editing() {
		return this.writing?.id ?? null;
	}

	edit(id: string, fresh = false) {
		const el = this.store.lookup(id);
		if (this.readOnly || !el || !isTextual(el)) return;
		if (this.writing?.id === id) return;
		this.endEdit();
		const field = document.createElement("textarea");
		field.className = "yb-field";
		field.value = el.text;
		field.rows = 1;
		field.setAttribute("aria-label", this.messages.actions.edit);
		this.writing = { id, field, fresh };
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

	protected typed() {
		const { writing } = this;
		const el = writing && this.store.lookup(writing.id);
		if (!writing || !el || !isTextual(el)) return;
		const next = keepTop(el, fitText({ ...el, text: writing.field.value }));
		this.store.preview(this.store.patch(() => next, new Set([el.id])));
		this.placeEditor();
		this.revealEditor();
	}

	/** Lay the text field exactly over the text it replaces. */
	protected placeEditor() {
		const { writing } = this;
		const el = writing && this.store.lookup(writing.id);
		if (!writing || !el || !isTextual(el)) return;
		const layout = layoutText(el);
		const { field } = writing;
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

	protected closeEditor() {
		const { writing } = this;
		if (!writing) return null;
		// First: removing a focused field fires `blur`, which comes back here.
		this.writing = null;
		writing.field.remove();
		return writing;
	}

	endEdit() {
		const writing = this.closeEditor();
		if (!writing) return;
		const el = this.store.lookup(writing.id);
		if (el?.type === "text" && !el.text.trim()) {
			if (writing.fresh) this.store.cancel();
			else
				this.store.commit(
					removeElements(this.store.elements, new Set([el.id])),
				);
		} else this.store.commit();
		this.redraw();
	}

	/* ------------------------------- overlay ------------------------------ */

	/** The selection and what input shows, in pixels of the screen. */
	protected drawOverlay(ctx: CanvasRenderingContext2D) {
		const { overlay } = this;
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
}
