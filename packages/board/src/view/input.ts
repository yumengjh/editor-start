import { distance, type Point, type Rect } from "../core/geometry";
import type { PointerTool } from "../options";
import { isPen } from "../ui/tray";
import { Arranger, type Gesture } from "./arrange";
import { inRect } from "./hit";
import type { BoardView } from "./view";

const isMac = () => /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** Pointer, wheel and keyboard input of one board. */
export class Input {
	private readonly cleanups: (() => void)[] = [];
	private readonly pointers = new Map<number, Point>();
	private gesture: Gesture | null = null;
	private active: number | null = null;
	private pinch: { distance: number; middle: Point } | null = null;
	/** After a pen was used, fingers move the board instead of drawing. */
	private penSeen = false;
	private penDown = false;
	private space = false;
	private pressTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly hands: Arranger;

	constructor(private readonly view: BoardView) {
		this.hands = new Arranger(view);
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
				view.toBoard(view.at(drop)),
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
			view.zoomAt(view.at(pinch), zoom * pinch.scale);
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

	/* ------------------------------ pointers ------------------------------ */

	private down(e: PointerEvent) {
		const { view } = this;
		if ((e.target as HTMLElement).closest(".yb-field")) return;
		// A palm resting on the screen while the pen draws.
		if (e.pointerType === "touch" && this.penDown) return;
		// Keeps the focus here, and the browser from selecting text.
		e.preventDefault();
		const at = this.view.at(e);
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
		const at = this.view.at(e);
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
			if (this.pressTimer !== undefined && this.hands.moved(at, e))
				this.clearPress();
			this.gesture.move(at, e);
		}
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
		gesture?.end(this.view.at(e), e);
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
		const grip = this.hands.gripAt(at, 9);
		if (grip) return this.cursor(this.hands.gripCursor(grip));
		if (tool === "lasso") {
			const frame = view.store.selection.size && this.hands.inFrame(at);
			return this.cursor(frame ? "move" : "crosshair");
		}
		if (tool !== "select") return this.cursor("crosshair");
		this.cursor(
			this.hands.elementAt(at, e) || this.hands.inFrame(at)
				? "move"
				: "default",
		);
	}

	/* ------------------------------- presses ------------------------------ */

	private start(at: Point, e: PointerEvent): Gesture | null {
		this.hands.press(at);
		const { view } = this;
		const tool = view.getTool();
		const touch = e.pointerType === "touch";
		if (e.button === 1 || this.space || view.readOnly) return this.panning(at);
		if (e.button !== 0) return null;
		if (tool !== "select" && touch && this.penSeen) return this.panning(at);
		if (isPen(tool)) return this.hands.drawing(tool, e);
		if (tool === "eraser") return this.hands.erasing(at);

		const grip = this.hands.gripAt(at, touch ? 20 : 10);
		if (grip) return this.hands.gripping(grip, at);
		if (tool === "lasso")
			return this.hands.inFrame(at)
				? this.hands.moving(at, null, e)
				: this.hands.lassoing(at);

		const el = this.hands.elementAt(at, e);
		if (el) {
			const picked = view.store.selection.has(el.id);
			if (!picked && !e.shiftKey) view.store.select([el.id]);
			return this.hands.moving(at, { el, picked }, e);
		}
		if (this.hands.inFrame(at)) return this.hands.moving(at, null, e);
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
				if (!this.hands.moved(at, e)) {
					if (tapClears) view.store.select([]);
					this.hands.forgetTap();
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
				if (!view.overlay.marquee && !this.hands.moved(at, e)) return;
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
				if (this.hands.tapped(at, null) && view.offers("text"))
					view.addText(view.toBoard(at));
			},
			cancel: () => {
				view.overlay = {};
				store.select(before);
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
		this.openMenu(this.view.at(e));
	}
	private openMenu(at: Point) {
		const { view } = this;
		if (view.readOnly) return;
		const el = this.hands.elementAt(at, {});
		if (el && !view.store.selection.has(el.id)) view.store.select([el.id]);
		else if (!el && !this.hands.inFrame(at)) view.store.select([]);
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
			view.zoomAt(view.at(e), view.camera.z * Math.exp(-step * 0.008));
		} else if (e.shiftKey && !dx) view.pan(-dy, 0);
		else view.pan(-dx, -dy);
	}

	/* ------------------------------ keyboard ------------------------------ */

	private key(e: KeyboardEvent) {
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
		if (!mod && !onButton) this.hands.typing(e);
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
			}
			return this.hands.withMod(key, e);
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
		if (this.hands.command(key, e)) return true;
		// Letters go into the selected text instead.
		if (this.hands.takesLetters) return false;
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
			view.setTool(draw[key as keyof typeof draw] as PointerTool);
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
