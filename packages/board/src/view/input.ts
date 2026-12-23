import {
	rectsOf,
	removeElements,
	resizeTo,
	rotateAbout,
	scaleAbout,
	snapRect,
	translate,
} from "../core/edit";
import {
	boundsOfAll,
	centerOf,
	contains,
	distance,
	inflate,
	intersects,
	lineShape,
	type Point,
	type Rect,
	rotatePoint,
	sideAnchor,
} from "../core/geometry";
import {
	type BoardElement,
	type BoxElement,
	type InkElement,
	type InkTool,
	isTextual,
	type LineElement,
	type LineEnd,
	newId,
	type Side,
} from "../core/model";
import { paintInk } from "../core/paint";
import { type InkPoint, packPoints, thinPoints } from "../core/points";
import { hits, inLasso, inRect, strokeDistance, topmost } from "./hit";
import type { BoardView, Grip } from "./view";

/** One press of the pointer, from down to up. Points are screen pixels. */
interface Gesture {
	move(at: Point, e: PointerEvent): void;
	end(at: Point, e: PointerEvent): void;
	cancel(): void;
}

const isMac = () => /Mac|iP(hone|ad|od)/.test(navigator.platform);
const isInk = (tool: string): tool is InkTool =>
	tool === "pen" || tool === "marker" || tool === "pencil";

/** Strokes are kept in whole numbers of a unit that is fine at their zoom. */
const inkUnit = (z: number) =>
	8 * 2 ** Math.min(5, Math.max(0, Math.ceil(Math.log2(z))));

/** Pointer, wheel and keyboard input of one board. */
export class Input {
	private readonly cleanups: (() => void)[] = [];
	private readonly pointers = new Map<number, Point>();
	private gesture: Gesture | null = null;
	private active: number | null = null;
	private pressedAt: Point = { x: 0, y: 0 };
	private pinch: { distance: number; middle: Point } | null = null;
	/** After a pen was used, fingers move the board instead of drawing. */
	private penSeen = false;
	private penDown = false;
	private space = false;
	private pressTimer: ReturnType<typeof setTimeout> | undefined;
	private lastTap: { at: Point; time: number; id: string | null } | null = null;

	constructor(private readonly view: BoardView) {
		const { root, surface } = view;
		this.on(surface, "pointerdown", (e) => this.down(e as PointerEvent));
		this.on(surface, "pointermove", (e) => this.move(e as PointerEvent));
		this.on(surface, "pointerup", (e) => this.up(e as PointerEvent));
		this.on(surface, "pointercancel", (e) => this.lost(e as PointerEvent));
		this.on(surface, "pointerleave", () => this.leave());
		this.on(surface, "contextmenu", (e) => this.menu(e as MouseEvent));
		this.on(root, "wheel", (e) => this.wheel(e as WheelEvent), {
			passive: false,
		});
		this.on(root, "keydown", (e) => this.key(e as KeyboardEvent));
		this.on(root, "keyup", (e) => {
			if ((e as KeyboardEvent).key === " ") this.setSpace(false);
		});
		this.on(root, "blur", () => this.setSpace(false));
		this.on(surface, "dragover", (e) => {
			if (!view.readOnly) e.preventDefault();
		});
		this.on(surface, "drop", (e) => {
			const drop = e as DragEvent;
			if (view.readOnly || !drop.dataTransfer?.files.length) return;
			drop.preventDefault();
			drop.stopPropagation();
			void view.addImages(
				[...drop.dataTransfer.files],
				view.toBoard(this.at(drop)),
			);
		});
		// Trackpad pinches in Safari on a Mac; elsewhere they are wheel events.
		let zoom = 1;
		this.on(surface, "gesturestart", (e) => {
			e.preventDefault();
			zoom = view.camera.z;
		});
		this.on(surface, "gesturechange", (e) => {
			e.preventDefault();
			if (this.pointers.size) return;
			const pinch = e as MouseEvent & { scale: number };
			view.zoomAt(this.at(pinch), zoom * pinch.scale);
		});
	}

	private on(
		target: EventTarget,
		type: string,
		listener: (e: Event) => void,
		options?: AddEventListenerOptions,
	) {
		target.addEventListener(type, listener, options);
		this.cleanups.push(() =>
			target.removeEventListener(type, listener, options),
		);
	}

	destroy() {
		clearTimeout(this.pressTimer);
		for (const cleanup of this.cleanups) cleanup();
	}

	private at(e: { clientX: number; clientY: number }): Point {
		const box = this.view.root.getBoundingClientRect();
		return { x: e.clientX - box.left, y: e.clientY - box.top };
	}

	/* ------------------------------ pointers ------------------------------ */

	private down(e: PointerEvent) {
		const { view } = this;
		if ((e.target as HTMLElement).closest(".yb-field")) return;
		// A palm resting on the screen while the pen draws.
		if (e.pointerType === "touch" && this.penDown) return;
		// Keeps the focus here, and the browser from selecting text.
		e.preventDefault();
		const at = this.at(e);
		view.endEdit();
		view.focus();
		view.stopMotion();
		view.chrome.closePopover();
		view.surface.setPointerCapture(e.pointerId);
		if (e.pointerType === "pen") {
			this.penSeen = true;
			this.penDown = true;
		}
		this.pointers.set(e.pointerId, at);
		if (e.pointerType === "touch" && this.pointers.size === 2) {
			this.drop();
			this.startPinch();
			return;
		}
		if (this.pointers.size > 1) return;
		this.active = e.pointerId;
		this.gesture = this.start(at, e);
		if (e.pointerType === "touch" && view.getTool() === "select") {
			this.pressTimer = setTimeout(() => {
				this.drop();
				this.openMenu(at);
			}, 500);
		}
	}

	private move(e: PointerEvent) {
		const at = this.at(e);
		if (!this.pointers.has(e.pointerId)) {
			this.hover(at, e);
			return;
		}
		const from = this.pointers.get(e.pointerId) as Point;
		this.pointers.set(e.pointerId, at);
		if (this.pinch) {
			this.movePinch();
			return;
		}
		if (e.pointerId !== this.active || !this.gesture) return;
		if (distance(from, at) > 0) {
			if (this.pressTimer !== undefined && this.moved(at, e)) this.clearPress();
			this.gesture.move(at, e);
		}
	}
	private moved(at: Point, e: PointerEvent) {
		return distance(this.pressedAt, at) > (e.pointerType === "touch" ? 8 : 3);
	}
	private clearPress() {
		clearTimeout(this.pressTimer);
		this.pressTimer = undefined;
	}

	private up(e: PointerEvent) {
		if (!this.pointers.delete(e.pointerId)) return;
		if (e.pointerType === "pen") this.penDown = false;
		this.clearPress();
		if (this.pinch) {
			// The finger that stays does not start anything new.
			if (this.pointers.size < 2) this.endPinch();
			return;
		}
		if (e.pointerId !== this.active) return;
		const { gesture } = this;
		this.gesture = null;
		this.active = null;
		this.view.busy = false;
		gesture?.end(this.at(e), e);
		this.view.redraw();
	}

	private lost(e: PointerEvent) {
		if (!this.pointers.delete(e.pointerId)) return;
		if (e.pointerType === "pen") this.penDown = false;
		if (this.pinch && this.pointers.size < 2) this.endPinch();
		if (e.pointerId === this.active) this.drop();
	}

	/** Give up the press under way, as if it had not happened. */
	private drop() {
		this.clearPress();
		const { gesture } = this;
		this.gesture = null;
		this.active = null;
		this.view.busy = false;
		gesture?.cancel();
		this.view.redraw();
	}

	private fingers() {
		const [a, b] = [...this.pointers.values()];
		return {
			distance: Math.max(1, distance(a, b)),
			middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
		};
	}
	private startPinch() {
		this.pinch = this.fingers();
		this.view.busy = true;
	}
	private movePinch() {
		if (!this.pinch || this.pointers.size < 2) return;
		const next = this.fingers();
		const { view } = this;
		const camera = view.zoomedAt(
			this.pinch.middle,
			(view.camera.z * next.distance) / this.pinch.distance,
		);
		view.moveCamera({
			...camera,
			x: camera.x + next.middle.x - this.pinch.middle.x,
			y: camera.y + next.middle.y - this.pinch.middle.y,
		});
		this.pinch = next;
	}
	private endPinch() {
		this.pinch = null;
		this.active = null;
		this.view.busy = false;
		this.view.redraw();
	}

	private leave() {
		if (this.view.overlay.eraser && !this.gesture) {
			this.view.overlay = {};
			this.view.redrawOverlay();
		}
	}

	/* ------------------------------- cursor ------------------------------- */

	private cursor(name: string) {
		this.view.surface.style.cursor = name;
	}
	private setSpace(down: boolean) {
		if (this.space === down) return;
		this.space = down;
		this.cursor(down ? "grab" : "");
	}

	private hover(at: Point, e: PointerEvent) {
		if (e.pointerType === "touch") return;
		const { view } = this;
		const tool = view.getTool();
		if (this.space || view.readOnly) return this.cursor("grab");
		if (tool === "eraser") {
			view.overlay = { eraser: at };
			view.redrawOverlay();
			return this.cursor("none");
		}
		const grip = this.gripAt(at, 9);
		if (grip) return this.cursor(this.gripCursor(grip));
		if (tool === "lasso") {
			const frame = view.store.selection.size && this.inFrame(at);
			return this.cursor(frame ? "move" : "crosshair");
		}
		if (tool !== "select") return this.cursor("crosshair");
		this.cursor(this.elementAt(at, e) || this.inFrame(at) ? "move" : "default");
	}

	private gripCursor(grip: Grip): string {
		if (grip.kind === "rotate") return "grab";
		if (grip.kind !== "resize" || !grip.handle)
			return grip.kind === "end" ? "move" : "crosshair";
		const { x, y } = grip.handle;
		const base = x && y ? (x === y ? 45 : 135) : x ? 0 : 90;
		const turn = base + (this.view.frame()?.rotation ?? 0);
		const step = ((Math.round(turn / 45) % 4) + 4) % 4;
		return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][step];
	}

	/* ----------------------------- hit testing ---------------------------- */

	private tolerance(e: { pointerType?: string }) {
		return (e.pointerType === "touch" ? 14 : 6) / this.view.camera.z;
	}
	private elementAt(at: Point, e: { pointerType?: string }) {
		const { view } = this;
		return topmost(
			view.store.elements,
			view.toBoard(at),
			this.tolerance(e),
			view.store.lookup,
		);
	}
	private gripAt(at: Point, reach: number): Grip | null {
		let best: Grip | null = null;
		let nearest = reach;
		for (const grip of this.view.grips()) {
			const off = distance(grip.at, at);
			if (off <= nearest) {
				nearest = off;
				best = grip;
			}
		}
		return best;
	}
	/** Inside the box around several elements, or a lassoed one. */
	private inFrame(at: Point): boolean {
		const { view } = this;
		const { size } = view.store.selection;
		if (!size || (size === 1 && view.getTool() !== "lasso")) return false;
		const frame = view.frame();
		if (!frame) return false;
		const p = rotatePoint(view.toBoard(at), centerOf(frame), -frame.rotation);
		return contains(inflate(frame, 6 / view.camera.z), p);
	}

	/* ------------------------------- presses ------------------------------ */

	private start(at: Point, e: PointerEvent): Gesture | null {
		this.pressedAt = at;
		const { view } = this;
		const tool = view.getTool();
		const touch = e.pointerType === "touch";
		if (e.button === 1 || this.space || view.readOnly) return this.panning(at);
		if (e.button !== 0) return null;
		if (tool !== "select" && touch && this.penSeen) return this.panning(at);
		if (isInk(tool)) return this.drawing(tool, at, e);
		if (tool === "eraser") return this.erasing(at);

		const grip = this.gripAt(at, touch ? 20 : 10);
		if (grip) return this.gripping(grip, at);
		if (tool === "lasso")
			return this.inFrame(at) ? this.moving(at, null, e) : this.lassoing(at);

		const el = this.elementAt(at, e);
		if (el) {
			const picked = view.store.selection.has(el.id);
			if (!picked && !e.shiftKey) view.store.select([el.id]);
			return this.moving(at, { el, picked }, e);
		}
		if (this.inFrame(at)) return this.moving(at, null, e);
		return touch ? this.panning(at, true) : this.marquee(at, e.shiftKey);
	}

	private panning(from: Point, tapClears = false): Gesture {
		const { view } = this;
		let last = from;
		let time = performance.now();
		let vx = 0;
		let vy = 0;
		if (!tapClears) this.cursor("grabbing");
		return {
			move: (at) => {
				const now = performance.now();
				const step = Math.max(1, now - time);
				vx = vx * 0.6 + ((at.x - last.x) / step) * 0.4;
				vy = vy * 0.6 + ((at.y - last.y) / step) * 0.4;
				view.pan(at.x - last.x, at.y - last.y);
				last = at;
				time = now;
			},
			end: (at, e) => {
				this.cursor(this.space || view.readOnly ? "grab" : "");
				if (!this.moved(at, e)) {
					if (tapClears) view.store.select([]);
					this.lastTap = null;
				} else if (e.pointerType !== "mouse" && performance.now() - time < 60)
					view.coast(vx, vy);
			},
			cancel: () => this.cursor(""),
		};
	}

	private marquee(from: Point, add: boolean): Gesture {
		const { view } = this;
		const { store } = view;
		const before = add ? [...store.selection] : [];
		const start = view.toBoard(from);
		return {
			move: (at, e) => {
				if (!view.overlay.marquee && !this.moved(at, e)) return;
				const to = view.toBoard(at);
				const rect: Rect = {
					x: Math.min(start.x, to.x),
					y: Math.min(start.y, to.y),
					w: Math.abs(to.x - start.x),
					h: Math.abs(to.y - start.y),
				};
				view.busy = true;
				view.overlay = { marquee: rect };
				store.select([
					...before,
					...inRect(store.elements, rect, store.lookup).map((el) => el.id),
				]);
				view.redrawOverlay();
			},
			end: (at) => {
				if (view.overlay.marquee) {
					view.overlay = {};
					return;
				}
				if (!add) store.select([]);
				if (this.tapped(at, null) && view.offers("text"))
					view.addText(view.toBoard(at));
			},
			cancel: () => {
				view.overlay = {};
				store.select(before);
			},
		};
	}

	/** Remember a tap; true for the second one in the same place. */
	private tapped(at: Point, id: string | null): boolean {
		const now = performance.now();
		const again =
			this.lastTap !== null &&
			now - this.lastTap.time < 400 &&
			this.lastTap.id === id &&
			distance(this.lastTap.at, at) < 16;
		this.lastTap = again ? null : { at, time: now, id };
		return again;
	}

	private moving(
		from: Point,
		hit: { el: BoardElement; picked: boolean } | null,
		down: PointerEvent,
	): Gesture {
		const { view } = this;
		const { store } = view;
		const start = view.toBoard(from);
		let originals: readonly BoardElement[] | null = null;
		let box: Rect | null = null;
		let others: Rect[] = [];
		return {
			move: (at, e) => {
				if (!originals) {
					if (!this.moved(at, e)) return;
					if (hit && !store.selection.has(hit.el.id))
						store.select([...store.selection, hit.el.id]);
					originals = store.elements;
					box = boundsOfAll(store.selected, store.lookup);
					const visible = view.visible();
					others = rectsOf(
						originals.filter((el) => !store.selection.has(el.id)),
						store.lookup,
					)
						.filter((r) => intersects(r, visible))
						.slice(-200);
					view.busy = true;
				}
				const to = view.toBoard(at);
				let dx = to.x - start.x;
				let dy = to.y - start.y;
				if (e.shiftKey) {
					if (Math.abs(dx) > Math.abs(dy)) dy = 0;
					else dx = 0;
				}
				view.overlay = {};
				if (
					box &&
					!e.altKey &&
					store.selected.some((el) => el.type !== "ink")
				) {
					const snap = snapRect(
						{ ...box, x: box.x + dx, y: box.y + dy },
						others,
						6 / view.camera.z,
					);
					dx += snap.dx;
					dy += snap.dy;
					view.overlay = { guides: snap.guides };
				}
				store.preview(
					originals.map((el) =>
						store.selection.has(el.id) ? translate(el, dx, dy) : el,
					),
				);
			},
			end: (at) => {
				view.overlay = {};
				if (originals) return store.commit();
				if (!hit) return;
				const { el, picked } = hit;
				if (down.shiftKey) {
					const next = new Set(store.selection);
					if (picked) next.delete(el.id);
					else next.add(el.id);
					return store.select(next);
				}
				store.select([el.id]);
				const twice = this.tapped(at, el.id);
				// On a phone, a tap on what is selected already is enough.
				if (
					isTextual(el) &&
					(twice || (picked && down.pointerType !== "mouse"))
				)
					view.edit(el.id);
			},
			cancel: () => {
				view.overlay = {};
				store.cancel();
			},
		};
	}

	private gripping(grip: Grip, from: Point): Gesture {
		const { view } = this;
		const { store } = view;
		if (grip.kind === "end" && grip.end) return this.pullingEnd(grip.end);
		if (grip.kind === "connect" && grip.side !== undefined)
			return this.connecting(store.selected[0] as BoxElement, grip.side);

		const originals = store.elements;
		const selected = store.selected;
		const frame = view.frame();
		if (!frame) return this.panning(from);
		const center = centerOf(frame);
		view.busy = true;
		const apply = (change: (el: BoardElement) => BoardElement) =>
			store.preview(
				originals.map((el) => (store.selection.has(el.id) ? change(el) : el)),
			);
		const done = {
			end: () => {
				view.overlay = {};
				store.commit();
			},
			cancel: () => {
				view.overlay = {};
				store.cancel();
			},
		};

		if (grip.kind === "rotate") {
			const middle = view.toScreen(center);
			const angle = (p: Point) =>
				(Math.atan2(p.y - middle.y, p.x - middle.x) * 180) / Math.PI;
			const start = angle(from);
			return {
				...done,
				move: (at, e) => {
					let turn = angle(at) - start;
					const total = frame.rotation + turn;
					const step = e.shiftKey ? 15 : 45;
					const near = Math.round(total / step) * step;
					if (e.shiftKey || Math.abs(near - total) < 3)
						turn = near - frame.rotation;
					apply((el) => rotateAbout(el, center, turn));
				},
			};
		}

		const handle = grip.handle ?? { x: 1, y: 1 };
		// The handle sits a little off the corner: keep that distance.
		const corner = rotatePoint(
			{
				x: center.x + (handle.x * frame.w) / 2,
				y: center.y + (handle.y * frame.h) / 2,
			},
			center,
			frame.rotation,
		);
		const offset = {
			x: view.toScreen(corner).x - from.x,
			y: view.toScreen(corner).y - from.y,
		};
		const target = (at: Point) =>
			view.toBoard({ x: at.x + offset.x, y: at.y + offset.y });
		const only = selected.length === 1 ? selected[0] : null;
		const min = 12 / view.camera.z;
		if (only && only.type !== "line") {
			const fixed = only.type !== "shape" && only.type !== "sticky";
			return {
				...done,
				move: (at, e) =>
					apply(() =>
						resizeTo(only, handle, target(at), {
							min: only.type === "ink" ? Math.min(min, only.w, only.h) : min,
							keepRatio: fixed || e.shiftKey,
						}),
					),
			};
		}
		// Several at once: scale the whole group about the opposite corner.
		const origin = {
			x: center.x - (handle.x * frame.w) / 2,
			y: center.y - (handle.y * frame.h) / 2,
		};
		const diagonal = { x: corner.x - origin.x, y: corner.y - origin.y };
		const length = diagonal.x ** 2 + diagonal.y ** 2 || 1;
		return {
			...done,
			move: (at) => {
				const to = target(at);
				const by = Math.max(
					0.05,
					((to.x - origin.x) * diagonal.x + (to.y - origin.y) * diagonal.y) /
						length,
				);
				apply((el) => scaleAbout(el, origin, by));
			},
		};
	}

	/* -------------------------------- lines ------------------------------- */

	/** The element and side a line dropped here would attach to. */
	private attachAt(at: Point, except: string | undefined) {
		const { view } = this;
		const p = view.toBoard(at);
		const el = topmost(
			view.store.elements,
			p,
			18 / view.camera.z,
			view.store.lookup,
			(el) => el.type !== "line" && el.type !== "ink" && el.id !== except,
		);
		if (!el || el.type === "line") return null;
		let side: Side = 0;
		let nearest = Number.POSITIVE_INFINITY;
		for (const s of [0, 1, 2, 3] as const) {
			const off = distance(sideAnchor(el, s, 0).at, p);
			if (off < nearest) {
				nearest = off;
				side = s;
			}
		}
		return { id: el.id, side };
	}

	private endAt(at: Point, except: string | undefined): LineEnd {
		const p = this.view.toBoard(at);
		const attach = this.attachAt(at, except);
		this.view.overlay = attach ? { attach } : {};
		return attach ? { ...p, to: attach.id, side: attach.side } : p;
	}

	private pullingEnd(end: "a" | "b"): Gesture {
		const { view } = this;
		const { store } = view;
		const line = store.selected[0] as LineElement;
		const other = line[end === "a" ? "b" : "a"];
		view.busy = true;
		return {
			move: (at, e) => {
				let next = this.endAt(at, other.to);
				if (e.shiftKey && next.to === undefined) {
					const s = lineShape(line, store.lookup);
					const from = end === "a" ? s.b : s.a;
					const angle =
						(Math.round(
							Math.atan2(next.y - from.y, next.x - from.x) / (Math.PI / 12),
						) *
							Math.PI) /
						12;
					const length = distance(from, next);
					next = {
						x: from.x + Math.cos(angle) * length,
						y: from.y + Math.sin(angle) * length,
					};
				}
				store.preview(store.patch(() => ({ ...line, [end]: next })));
			},
			end: () => {
				view.overlay = {};
				store.commit();
			},
			cancel: () => {
				view.overlay = {};
				store.cancel();
			},
		};
	}

	private connecting(source: BoxElement, side: Side): Gesture {
		const { view } = this;
		const { store } = view;
		const originals = store.elements;
		const id = newId();
		const anchor = sideAnchor(source, side).at;
		view.busy = true;
		return {
			move: (at, e) => {
				if (!this.moved(at, e)) return;
				const line: LineElement = {
					id,
					type: "line",
					a: { ...anchor, to: source.id, side },
					b: this.endAt(at, source.id),
					route: "curved",
					color: "auto",
					strokeWidth: 2.5,
					arrowEnd: true,
				};
				store.preview([...originals, line]);
			},
			end: () => {
				view.overlay = {};
				const line = store.lookup(id);
				store.commit();
				if (line) store.select([id]);
			},
			cancel: () => {
				view.overlay = {};
				store.cancel();
			},
		};
	}

	/* ------------------------------- drawing ------------------------------ */

	private drawing(tool: InkTool, from: Point, down: PointerEvent): Gesture {
		const { view } = this;
		const { color, size } = view.pens[tool];
		// Mice and fingers have no pressure: a faster line gets thinner instead.
		const real = down.pointerType === "pen" && down.pressure > 0;
		const points: InkPoint[] = [];
		let last = from;
		let time = down.timeStamp;
		let pressure = real ? down.pressure : 0.55;
		const add = (at: Point, e: PointerEvent, exact = false) => {
			const raw = view.toBoard(at);
			const previous = points[points.length - 1];
			const steady = exact || !previous ? 1 : 0.6;
			const x = previous ? previous.x + (raw.x - previous.x) * steady : raw.x;
			const y = previous ? previous.y + (raw.y - previous.y) * steady : raw.y;
			if (real) pressure += ((e.pressure || pressure) - pressure) * 0.5;
			else if (tool !== "marker") {
				const speed = distance(at, last) / Math.max(1, e.timeStamp - time);
				const goal = Math.min(0.72, Math.max(0.36, 0.7 - speed * 0.13));
				pressure += (goal - pressure) * 0.12;
			}
			last = at;
			time = e.timeStamp;
			points.push({ x, y, p: pressure });
		};
		// In the units it will be kept in, so the pencil's texture stays the same.
		const unit = inkUnit(view.camera.z);
		const show = () => {
			const fine = points.map((p) => ({
				x: p.x * unit,
				y: p.y * unit,
				p: p.p,
			}));
			const ink = paintInk({ tool, color, size: size * unit }, fine);
			view.overlay = { ink, inkUnit: unit };
			view.redrawOverlay();
		};
		add(from, down);
		show();
		return {
			move: (_, e) => {
				const events = e.getCoalescedEvents?.() ?? [];
				for (const event of events.length ? events : [e])
					add(this.at(event), event);
				show();
			},
			end: (at, e) => {
				if (points.length > 1) add(at, e, true);
				view.overlay = {};
				view.store.commit([
					...view.store.elements,
					this.inkFrom(points, tool, color, size),
				]);
			},
			cancel: () => {
				view.overlay = {};
			},
		};
	}

	private inkFrom(
		points: readonly InkPoint[],
		tool: InkTool,
		color: string,
		size: number,
	): InkElement {
		const { z } = this.view.camera;
		const unit = inkUnit(z);
		const kept = thinPoints(points, 0.2 / z, 9 / z);
		const xs = kept.map((p) => p.x);
		const ys = kept.map((p) => p.y);
		const x = Math.min(...xs) - size / 2;
		const y = Math.min(...ys) - size / 2;
		const w = Math.max(...xs) + size / 2 - x;
		const h = Math.max(...ys) + size / 2 - y;
		return {
			id: newId(),
			type: "ink",
			tool,
			color,
			x,
			y,
			w,
			h,
			size: size * unit,
			nw: w * unit,
			nh: h * unit,
			points: packPoints(
				kept.map((p) => ({ x: (p.x - x) * unit, y: (p.y - y) * unit, p: p.p })),
			),
		};
	}

	private erasing(from: Point): Gesture {
		const { view } = this;
		const { store } = view;
		const gone = new Set<string>();
		let last = from;
		const rub = (at: Point) => {
			const steps = Math.max(1, Math.ceil(distance(last, at) / 6));
			for (let i = 1; i <= steps; i++) {
				const p = view.toBoard({
					x: last.x + ((at.x - last.x) * i) / steps,
					y: last.y + ((at.y - last.y) * i) / steps,
				});
				for (const el of store.elements)
					if (
						el.type === "ink" &&
						!gone.has(el.id) &&
						hits(el, p, 9 / view.camera.z, store.lookup) &&
						strokeDistance(el, p) <= 9 / view.camera.z
					)
						gone.add(el.id);
			}
			last = at;
			view.erasing = new Set(gone);
			view.overlay = { eraser: at };
			view.redraw();
		};
		rub(from);
		return {
			move: rub,
			end: (at, e) => {
				view.erasing = new Set();
				view.overlay = e.pointerType === "touch" ? {} : { eraser: at };
				if (gone.size) store.commit(removeElements(store.elements, gone));
			},
			cancel: () => {
				view.erasing = new Set();
				view.overlay = {};
			},
		};
	}

	private lassoing(from: Point): Gesture {
		const { view } = this;
		const { store } = view;
		const points = [view.toBoard(from)];
		store.select([]);
		return {
			move: (at) => {
				points.push(view.toBoard(at));
				view.overlay = { lasso: points };
				view.redrawOverlay();
			},
			end: (at, e) => {
				view.overlay = {};
				if (!this.moved(at, e) && points.length < 6) {
					const el = this.elementAt(at, e);
					if (el) store.select([el.id]);
					return;
				}
				store.select(
					inLasso(store.elements, points, store.lookup).map((el) => el.id),
				);
			},
			cancel: () => {
				view.overlay = {};
			},
		};
	}

	/* -------------------------------- menus ------------------------------- */

	private menu(e: MouseEvent) {
		if ((e.target as HTMLElement).closest(".yb-field")) return;
		e.preventDefault();
		// A long press on Android sends this too; the timer has handled it.
		if (this.pointers.size && this.pressTimer !== undefined) return;
		if ((e as PointerEvent).pointerType === "touch") return;
		this.openMenu(this.at(e));
	}
	private openMenu(at: Point) {
		const { view } = this;
		if (view.readOnly) return;
		const el = this.elementAt(at, {});
		if (el && !view.store.selection.has(el.id)) view.store.select([el.id]);
		else if (!el && !this.inFrame(at)) view.store.select([]);
		view.chrome.contextMenu(at);
	}

	private wheel(e: WheelEvent) {
		const { view } = this;
		// Panels scroll by themselves.
		if ((e.target as HTMLElement).closest(".yb-popover")) return;
		e.preventDefault();
		view.stopMotion();
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
		const dx = e.deltaX * unit;
		const dy = e.deltaY * unit;
		if (e.ctrlKey || e.metaKey) {
			const step = Math.max(-60, Math.min(60, dy));
			view.zoomAt(this.at(e), view.camera.z * Math.exp(-step * 0.008));
		} else if (e.shiftKey && !dx) view.pan(-dy, 0);
		else view.pan(-dx, -dy);
	}

	/* ------------------------------ keyboard ------------------------------ */

	private key(e: KeyboardEvent) {
		const { view } = this;
		const target = e.target as HTMLElement;
		if (target.matches("input, textarea")) return;
		const mod = isMac() ? e.metaKey : e.ctrlKey;
		const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
		const onButton = target.closest("button, [role=menu]") !== null;
		if (onButton && ["Enter", " ", "Tab"].includes(key)) return;
		if (this.command(key, mod, e)) {
			e.preventDefault();
			e.stopPropagation();
			return;
		}
		// Start typing into the selected note, shape or text.
		const [only, more] = view.store.selected;
		if (
			only &&
			!more &&
			isTextual(only) &&
			!mod &&
			!e.altKey &&
			!onButton &&
			(e.key.length === 1 || e.key === "Process") &&
			e.key !== " "
		) {
			// The key goes to the field that has the focus now.
			view.edit(only.id);
		}
	}

	private command(key: string, mod: boolean, e: KeyboardEvent): boolean {
		const { view } = this;
		const { store } = view;
		if (mod) {
			const middle = { x: view.width / 2, y: view.height / 2 };
			switch (key) {
				case "=":
				case "+":
					view.flyTo(view.zoomedAt(middle, view.getZoom() * 1.25));
					return true;
				case "-":
					view.flyTo(view.zoomedAt(middle, view.getZoom() / 1.25));
					return true;
				case "0":
					view.setZoom(1);
					return true;
			}
			if (view.readOnly) return false;
			switch (key) {
				case "z":
					if (e.shiftKey) view.redo();
					else view.undo();
					return true;
				case "y":
					view.redo();
					return true;
				case "a":
					view.selectAll();
					return true;
				case "d":
					view.duplicateSelected();
					return true;
				case "]":
					view.order(e.shiftKey ? "front" : "forward");
					return true;
				case "[":
					view.order(e.shiftKey ? "back" : "backward");
					return true;
			}
			return false;
		}
		if (e.altKey) return false;
		if (key === " ") {
			this.setSpace(true);
			return true;
		}
		if (key === "Escape" && view.chrome.closePopover()) return true;
		// Not with ⌘ or Ctrl: browsers keep those digits for their tabs.
		const fit = e.shiftKey && e.code === "Digit1";
		if (view.readOnly) {
			if (fit) view.zoomToFit();
			return fit;
		}
		if (key === "Escape") {
			if (this.gesture) this.drop();
			else if (store.selection.size) store.select([]);
			else if (view.getTool() !== "select") view.setTool("select");
			else return false;
			return true;
		}
		if (store.selection.size) {
			const step = e.shiftKey ? 10 : 1;
			const move = (dx: number, dy: number) => {
				store.commit(store.patch((el) => translate(el, dx * step, dy * step)));
				return true;
			};
			switch (key) {
				case "Delete":
				case "Backspace":
					view.removeSelected();
					return true;
				case "ArrowLeft":
					return move(-1, 0);
				case "ArrowRight":
					return move(1, 0);
				case "ArrowUp":
					return move(0, -1);
				case "ArrowDown":
					return move(0, 1);
				case "Enter": {
					const [only, more] = store.selected;
					if (!only || more || !isTextual(only)) return false;
					view.edit(only.id);
					return true;
				}
			}
			// Letters go into the selected text instead.
			if (store.selected.length === 1 && isTextual(store.selected[0]))
				return false;
		}
		if (fit) {
			view.zoomToFit();
			return true;
		}
		const draw = {
			p: "pen",
			m: "marker",
			b: "pencil",
			e: "eraser",
			l: "lasso",
		};
		if (key in draw && view.offers("draw")) {
			view.setTool(draw[key as keyof typeof draw] as InkTool);
			return true;
		}
		if (key === "v") {
			view.setTool("select");
			return true;
		}
		if (key === "t" && view.offers("text")) {
			view.addText();
			return true;
		}
		if (key === "n" && view.offers("sticky")) {
			view.addSticky("#ffe27a");
			return true;
		}
		return false;
	}
}
