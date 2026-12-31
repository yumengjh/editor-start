/**
 * What a press does to elements: draw, rub out, pick, move, resize, turn and
 * connect them. The same on a board and on the page of a document.
 */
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
	groupOf,
	type InkTool,
	isTextual,
	type LineElement,
	type LineEnd,
	newId,
	type Side,
} from "../core/model";
import { hits, inLasso, strokeDistance, topmost } from "./hit";
import type { Grip, Scene } from "./scene";
import { Stroke } from "./stroke";

/** One press of the pointer, from down to up. Points are screen pixels. */
export interface Gesture {
	move(at: Point, e: PointerEvent): void;
	end(at: Point, e: PointerEvent): void;
	cancel(): void;
}

export class Arranger {
	private pressedAt: Point = { x: 0, y: 0 };
	private lastTap: { at: Point; time: number; id: string | null } | null = null;

	constructor(private readonly scene: Scene) {}

	/** The press starts here. */
	press(at: Point) {
		this.pressedAt = at;
	}
	/** Far enough to be meant. */
	moved(at: Point, e: PointerEvent) {
		return distance(this.pressedAt, at) > (e.pointerType === "touch" ? 8 : 3);
	}
	forgetTap() {
		this.lastTap = null;
	}

	gripCursor(grip: Grip): string {
		if (grip.kind === "rotate") return "grab";
		if (grip.kind !== "resize" || !grip.handle)
			return grip.kind === "end" ? "move" : "crosshair";
		const { x, y } = grip.handle;
		const base = x && y ? (x === y ? 45 : 135) : x ? 0 : 90;
		const turn = base + (this.scene.frame()?.rotation ?? 0);
		const step = ((Math.round(turn / 45) % 4) + 4) % 4;
		return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][step];
	}

	/* ----------------------------- hit testing ---------------------------- */

	tolerance(e: { pointerType?: string }) {
		return (e.pointerType === "touch" ? 14 : 6) / this.scene.camera.z;
	}
	elementAt(at: Point, e: { pointerType?: string }) {
		const { scene } = this;
		return topmost(
			scene.store.elements,
			scene.toBoard(at),
			this.tolerance(e),
			scene.store.lookup,
		);
	}
	gripAt(at: Point, reach: number): Grip | null {
		let best: Grip | null = null;
		let nearest = reach;
		for (const grip of this.scene.grips()) {
			const off = distance(grip.at, at);
			if (off <= nearest) {
				nearest = off;
				best = grip;
			}
		}
		return best;
	}
	/** Inside the box around several elements, or a lassoed one. */
	inFrame(at: Point): boolean {
		const { scene } = this;
		const { size } = scene.store.selection;
		if (!size || (size === 1 && scene.getTool() !== "lasso")) return false;
		const frame = scene.frame();
		if (!frame) return false;
		const p = rotatePoint(scene.toBoard(at), centerOf(frame), -frame.rotation);
		return contains(inflate(frame, 6 / scene.camera.z), p);
	}

	/* ------------------------------- presses ------------------------------ */

	/** Remember a tap; true for the second one in the same place. */
	tapped(at: Point, id: string | null): boolean {
		const now = performance.now();
		const again =
			this.lastTap !== null &&
			now - this.lastTap.time < 400 &&
			this.lastTap.id === id &&
			distance(this.lastTap.at, at) < 16;
		this.lastTap = again ? null : { at, time: now, id };
		return again;
	}

	moving(
		from: Point,
		hit: { el: BoardElement; picked: boolean } | null,
		down: PointerEvent,
	): Gesture {
		const { scene } = this;
		const { store } = scene;
		const start = scene.toBoard(from);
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
					const visible = scene.visible();
					others = rectsOf(
						originals.filter((el) => !store.selection.has(el.id)),
						store.lookup,
					)
						.filter((r) => intersects(r, visible))
						.slice(-200);
					scene.busy = true;
				}
				const to = scene.toBoard(at);
				let dx = to.x - start.x;
				let dy = to.y - start.y;
				if (e.shiftKey) {
					if (Math.abs(dx) > Math.abs(dy)) dy = 0;
					else dx = 0;
				}
				scene.overlay = {};
				if (
					box &&
					!e.altKey &&
					store.selected.some((el) => el.type !== "ink")
				) {
					const snap = snapRect(
						{ ...box, x: box.x + dx, y: box.y + dy },
						others,
						6 / scene.camera.z,
					);
					dx += snap.dx;
					dy += snap.dy;
					scene.overlay = { guides: snap.guides };
				}
				store.preview(
					originals.map((el) =>
						store.selection.has(el.id) ? translate(el, dx, dy) : el,
					),
				);
			},
			end: (at) => {
				scene.overlay = {};
				if (originals) return store.commit();
				if (!hit) return;
				const { el, picked } = hit;
				if (down.shiftKey) {
					const next = new Set(store.selection);
					if (picked)
						for (const each of store.selected) {
							const isMate =
								groupOf(el) !== undefined && groupOf(each) === groupOf(el);
							if (each.id === el.id || isMate) next.delete(each.id);
						}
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
					scene.edit(el.id);
			},
			cancel: () => {
				scene.overlay = {};
				store.cancel();
			},
		};
	}

	gripping(grip: Grip, from: Point): Gesture | null {
		const { scene } = this;
		const { store } = scene;
		if (grip.kind === "end" && grip.end) return this.pullingEnd(grip.end);
		if (grip.kind === "connect" && grip.side !== undefined)
			return this.connecting(store.selected[0] as BoxElement, grip.side);

		const originals = store.elements;
		const selected = store.selected;
		const frame = scene.frame();
		if (!frame) return null;
		const center = centerOf(frame);
		scene.busy = true;
		const apply = (change: (el: BoardElement) => BoardElement) =>
			store.preview(
				originals.map((el) => (store.selection.has(el.id) ? change(el) : el)),
			);
		const done = {
			end: () => {
				scene.overlay = {};
				store.commit();
			},
			cancel: () => {
				scene.overlay = {};
				store.cancel();
			},
		};

		if (grip.kind === "rotate") {
			const middle = scene.toScreen(center);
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
			x: scene.toScreen(corner).x - from.x,
			y: scene.toScreen(corner).y - from.y,
		};
		const target = (at: Point) =>
			scene.toBoard({ x: at.x + offset.x, y: at.y + offset.y });
		const only = selected.length === 1 ? selected[0] : null;
		const min = 12 / scene.camera.z;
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
	attachAt(at: Point, except: string | undefined) {
		const { scene } = this;
		const p = scene.toBoard(at);
		const el = topmost(
			scene.store.elements,
			p,
			18 / scene.camera.z,
			scene.store.lookup,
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

	endAt(at: Point, except: string | undefined): LineEnd {
		const p = this.scene.toBoard(at);
		const attach = this.attachAt(at, except);
		this.scene.overlay = attach ? { attach } : {};
		return attach ? { ...p, to: attach.id, side: attach.side } : p;
	}

	pullingEnd(end: "a" | "b"): Gesture {
		const { scene } = this;
		const { store } = scene;
		const line = store.selected[0] as LineElement;
		const other = line[end === "a" ? "b" : "a"];
		scene.busy = true;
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
				scene.overlay = {};
				store.commit();
			},
			cancel: () => {
				scene.overlay = {};
				store.cancel();
			},
		};
	}

	connecting(source: BoxElement, side: Side): Gesture {
		const { scene } = this;
		const { store } = scene;
		const originals = store.elements;
		const id = newId();
		const anchor = sideAnchor(source, side).at;
		scene.busy = true;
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
				scene.overlay = {};
				const line = store.lookup(id);
				store.commit();
				if (line) store.select([id]);
			},
			cancel: () => {
				scene.overlay = {};
				store.cancel();
			},
		};
	}

	/* ------------------------------- drawing ------------------------------ */

	drawing(tool: InkTool, down: PointerEvent): Gesture {
		const { scene } = this;
		const stroke = new Stroke(
			{
				tool,
				...scene.pens[tool],
				at: (e) => scene.at(e),
				toBoard: (at) => scene.toBoard(at),
				zoom: scene.camera.z,
			},
			down,
		);
		const show = () => {
			scene.overlay = { ink: stroke.paint(), inkUnit: stroke.unit };
			scene.redrawOverlay();
		};
		show();
		return {
			move: (_, e) => {
				stroke.move(e);
				show();
			},
			end: (_, e) => {
				stroke.end(e);
				scene.overlay = {};
				scene.store.commit([...scene.store.elements, stroke.element()]);
			},
			cancel: () => {
				scene.overlay = {};
			},
		};
	}

	erasing(from: Point): Gesture {
		const { scene } = this;
		const { store } = scene;
		const gone = new Set<string>();
		let last = from;
		const rub = (at: Point) => {
			const steps = Math.max(1, Math.ceil(distance(last, at) / 6));
			for (let i = 1; i <= steps; i++) {
				const p = scene.toBoard({
					x: last.x + ((at.x - last.x) * i) / steps,
					y: last.y + ((at.y - last.y) * i) / steps,
				});
				for (const el of store.elements)
					if (
						el.type === "ink" &&
						!gone.has(el.id) &&
						hits(el, p, 9 / scene.camera.z, store.lookup) &&
						strokeDistance(el, p) <= 9 / scene.camera.z
					)
						gone.add(el.id);
			}
			last = at;
			scene.erasing = new Set(gone);
			scene.overlay = { eraser: at };
			scene.redraw();
		};
		rub(from);
		return {
			move: rub,
			end: (at, e) => {
				scene.erasing = new Set();
				scene.overlay = e.pointerType === "touch" ? {} : { eraser: at };
				if (gone.size) store.commit(removeElements(store.elements, gone));
			},
			cancel: () => {
				scene.erasing = new Set();
				scene.overlay = {};
			},
		};
	}

	lassoing(from: Point): Gesture {
		const { scene } = this;
		const { store } = scene;
		const points = [scene.toBoard(from)];
		store.select([]);
		return {
			move: (at) => {
				points.push(scene.toBoard(at));
				scene.overlay = { lasso: points };
				scene.redrawOverlay();
			},
			end: (at, e) => {
				scene.overlay = {};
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
				scene.overlay = {};
			},
		};
	}

	/* ------------------------------ keyboard ------------------------------ */

	private get only() {
		const [only, more] = this.scene.store.selected;
		return only && !more && isTextual(only) ? only : null;
	}
	/** One is selected that has a text: letters are for that. */
	get takesLetters() {
		return this.only !== null;
	}

	/** Start typing into the selected note, shape or text. */
	typing(e: KeyboardEvent) {
		const { only } = this;
		if (!only || e.metaKey || e.ctrlKey || e.altKey || e.key === " ") return;
		// The key goes to the field that has the focus now.
		if (e.key.length === 1 || e.key === "Process") this.scene.edit(only.id);
	}

	/** With ⌘ or Ctrl. */
	withMod(key: string, e: KeyboardEvent): boolean {
		const { scene } = this;
		switch (key) {
			case "d":
				scene.duplicateSelected();
				return true;
			case "]":
				scene.order(e.shiftKey ? "front" : "forward");
				return true;
			case "[":
				scene.order(e.shiftKey ? "back" : "backward");
				return true;
		}
		return false;
	}

	/** Without. */
	command(key: string, e: KeyboardEvent): boolean {
		const { scene } = this;
		const { store } = scene;
		if (!store.selection.size) return false;
		const step = e.shiftKey ? 10 : 1;
		const move = (dx: number, dy: number) => {
			store.commit(store.patch((el) => translate(el, dx * step, dy * step)));
			return true;
		};
		switch (key) {
			case "Delete":
			case "Backspace":
				scene.removeSelected();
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
				const { only } = this;
				if (only) scene.edit(only.id);
				return only !== null;
			}
		}
		return false;
	}
}
