import type { PointerEvent as PressEvent } from "react";
import type { SideLook } from "../../side";
import { keyboardViewport } from "../keyboard/viewport";
import {
	type Box,
	between,
	canDock,
	DOCKED,
	dockedWidth,
	type Edge,
	FLOATING,
	inside,
	type Room,
	resized,
	SHEET,
} from "./geometry";
import { holdView } from "./holdView";

/** What has the keyboard open while it has the focus. */
const WRITES =
	"input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/** With less than that above a sheet nothing of the text is to be seen, below the header. */
const COVERS_ALL = 120;

/** On this device, under the name of the panel. */
interface Kept {
	docked: boolean;
	width: number;
	/** Null: it was not moved yet. */
	box: Box | null;
	/** Of a sheet, in percent. */
	height: number;
}

const keyOf = (name: string) => `folio:side:${name}`;
const isNumber = (value: unknown): value is number => Number.isFinite(value);

function load(name: string): Kept {
	const kept: Kept = {
		docked: true,
		width: DOCKED.first,
		box: null,
		height: SHEET.first,
	};
	try {
		const raw = window.localStorage.getItem(keyOf(name));
		const { docked, width, height, box } = (
			raw ? JSON.parse(raw) : {}
		) as Partial<Kept>;
		if (typeof docked === "boolean") kept.docked = docked;
		if (isNumber(width)) kept.width = width;
		if (isNumber(height))
			kept.height = between(SHEET.least, height, SHEET.most);
		if (box && [box.left, box.top, box.width, box.height].every(isNumber))
			kept.box = {
				...box,
				width: Math.max(FLOATING.minWidth, box.width),
				height: Math.max(FLOATING.minHeight, box.height),
			};
	} catch {
		// Not allowed here, or not ours: as if it was opened for the first time.
	}
	return kept;
}

const matches = (query: string) => window.matchMedia(query).matches;
const coarse = () => matches("(pointer: coarse)");
const still = () => matches("(prefers-reduced-motion: reduce)");

/** A narrow window, or a phone on its side. */
const isSheet = () =>
	matches("(max-width: 720px)") ||
	(coarse() && Math.min(window.screen.width, window.screen.height) <= 480);

/** How far it is from the edges of the window. */
const MARGIN = 12;

/** What is scrolled in an element starts from the top when that is moved in the page. */
function keepScrolls(element: HTMLElement) {
	const scrolled = [...element.querySelectorAll("*")].flatMap((each) =>
		each.scrollTop || each.scrollLeft
			? [{ each, top: each.scrollTop, left: each.scrollLeft }]
			: [],
	);
	return () => {
		for (const { each, top, left } of scrolled) {
			each.scrollTop = top;
			each.scrollLeft = left;
		}
	};
}

/** So does the focus, and the caret with it. */
function keepFocused(element: HTMLElement) {
	const active = document.activeElement;
	if (!(active instanceof HTMLElement) || !element.contains(active))
		return () => {};
	const field =
		active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement
			? active
			: null;
	const start = field?.selectionStart ?? null;
	const end = field?.selectionEnd ?? null;
	return () => {
		active.focus({ preventScroll: true });
		if (start !== null) field?.setSelectionRange(start, end);
	};
}

/**
 * Where the panel is in the page, how large, and how it comes and goes. Docked
 * it is in the editor and scrolls with it; else it is in the layer of the
 * menus, for in the editor nothing can be fixed to the window.
 */
export class SideFrame {
	look: SideLook = "docked";
	/** There is room to dock it. */
	dockable = true;
	/** For the one that reads the page out. */
	percent = SHEET.first;
	width = DOCKED.first;
	most = DOCKED.most;
	private readonly kept: Kept;
	private box: Box = { left: 0, top: 0, width: 0, height: 0 };
	private frame = 0;
	private ended = false;

	constructor(
		readonly element: HTMLElement,
		private readonly root: HTMLElement,
		private readonly layer: HTMLElement,
		private readonly name: string,
		private readonly from: () => Element | null,
		/** It has another look or size. */
		private readonly changed: () => void,
		/** How much of the editor it takes. */
		private readonly onRoom: (width: number) => void,
	) {
		this.kept = load(name);
	}

	/** Put into the page, not seen yet; returns what takes it out again. */
	start(): () => void {
		this.ended = false;
		this.place();
		const { root } = this;
		const observer = new ResizeObserver(this.later);
		observer.observe(root);
		const view = window.visualViewport;
		window.addEventListener("resize", this.later);
		view?.addEventListener("resize", this.later);
		view?.addEventListener("scroll", this.later);
		document.addEventListener("focusin", this.later);
		document.addEventListener("focusout", this.later);
		return () => {
			this.ended = true;
			cancelAnimationFrame(this.frame);
			this.frame = 0;
			observer.disconnect();
			window.removeEventListener("resize", this.later);
			view?.removeEventListener("resize", this.later);
			view?.removeEventListener("scroll", this.later);
			document.removeEventListener("focusin", this.later);
			document.removeEventListener("focusout", this.later);
			this.element.remove();
			this.room(0);
			delete root.dataset.side;
			root.style.removeProperty("--fo-side-high");
			root.removeAttribute("data-side-covers");
		};
	}

	/** Comes in, or back from wherever it is on its way out. */
	show() {
		const { element } = this;
		if ("shown" in element.dataset) return;
		this.grow();
		// It starts from there, and not where it ends.
		element.getBoundingClientRect();
		element.dataset.shown = "";
	}

	/** Goes out; says how long that takes, ms. */
	hide(): number {
		this.grow();
		delete this.element.dataset.shown;
		return still() ? 150 : this.look === "floating" ? 160 : 240;
	}

	/** A floating one grows out of its button. */
	private grow() {
		const inner = this.inner;
		if (!inner) return;
		const button =
			this.look === "floating" ? this.from()?.getBoundingClientRect() : null;
		if (!button?.width) {
			inner.style.transformOrigin = "";
			inner.style.removeProperty("--fo-from");
			return;
		}
		const { left, top, width } = this.box;
		const x = Math.round(button.left + button.width / 2 - left);
		const y = Math.round(button.top + button.height / 2 - top);
		inner.style.transformOrigin = `${x}px ${y}px`;
		inner.style.setProperty(
			"--fo-from",
			between(0.1, button.width / width, 0.5).toFixed(3),
		);
	}

	private get inner() {
		return this.element.querySelector<HTMLElement>(":scope > .fo-side-box");
	}

	private readonly later = () => {
		if (this.frame || this.ended) return;
		this.frame = requestAnimationFrame(() => {
			this.frame = 0;
			this.place();
		});
	};

	place() {
		const { element, root, kept } = this;
		const { width: editor } = root.getBoundingClientRect();
		this.dockable = root.dataset.layout !== "compact" && canDock(editor);
		const look = isSheet()
			? "sheet"
			: kept.docked && this.dockable
				? "docked"
				: "floating";
		// Only once it has its size again can it be scrolled.
		const moves = look !== this.look || !element.parentNode;
		const scrolls = moves ? keepScrolls(element) : null;
		if (moves) this.wear(look);
		if (look === "docked") this.dock(editor);
		else if (look === "floating") this.float();
		else this.lift();
		scrolls?.();
		this.changed();
	}

	private wear(look: SideLook) {
		const { element, root, layer } = this;
		const focus = keepFocused(element);
		this.look = look;
		element.dataset.look = look;
		element.removeAttribute("style");
		element.removeAttribute("data-away");
		this.inner?.style.removeProperty("padding-bottom");
		root.dataset.side = look;
		if (look !== "docked") this.room(0);
		if (look !== "sheet") root.style.removeProperty("--fo-side-high");
		const place = look === "docked" ? root : layer;
		if (element.parentNode === place) return;
		// The menus of the same layer are above it.
		if (place === layer) layer.prepend(element);
		else root.append(element);
		focus();
	}

	/** Taken from the text, all at once. */
	private room(width: number) {
		const { root } = this;
		const next = width ? `${width}px` : "";
		if (root.style.getPropertyValue("--fo-side") === next) return;
		const hold = holdView(root);
		if (next) root.style.setProperty("--fo-side", next);
		else root.style.removeProperty("--fo-side");
		hold();
		this.onRoom(width);
	}

	/** What the keyboard leaves; without one, null. */
	private typing() {
		if (!coarse()) return null;
		const view = keyboardViewport.read();
		return view.open ? view : null;
	}

	private get focused() {
		return this.element.contains(document.activeElement);
	}

	private dock(editor: number) {
		this.width = dockedWidth(this.kept.width, editor);
		this.most = Math.min(DOCKED.most, Math.floor(editor - DOCKED.text));
		this.element.style.width = `${this.width}px`;
		this.room(this.width);
		// On a tablet, what is at the bottom stays above the keyboard.
		const keyboard = this.focused ? this.typing() : null;
		const { inner } = this;
		if (!inner) return;
		const covered = keyboard
			? inner.getBoundingClientRect().bottom - keyboard.top - keyboard.height
			: 0;
		inner.style.paddingBottom = covered > 0 ? `${Math.round(covered)}px` : "";
	}

	private get space(): Room {
		const top =
			Number.parseFloat(
				getComputedStyle(this.layer).getPropertyValue("--fo-safe-top"),
			) || 0;
		const keyboard = this.focused ? this.typing() : null;
		return {
			left: MARGIN,
			top: MARGIN + top,
			right: document.documentElement.clientWidth - MARGIN,
			bottom:
				(keyboard ? keyboard.top + keyboard.height : window.innerHeight) -
				MARGIN,
		};
	}

	/** Under its button, or at the top of the editor, on the right. */
	private first(): Box {
		const editor = this.root.getBoundingClientRect();
		const button = this.from()?.getBoundingClientRect();
		const { width, height } = FLOATING;
		const under =
			button?.width && button.bottom < window.innerHeight / 2
				? button.bottom
				: editor.top;
		return {
			left: Math.min(editor.right, window.innerWidth) - MARGIN - width,
			top: Math.max(under, 0) + MARGIN,
			width,
			height: Math.min(
				height,
				Math.max(
					FLOATING.minHeight,
					window.innerHeight - Math.max(under, 0) - 2 * MARGIN,
				),
			),
		};
	}

	private float() {
		this.set(inside(this.kept.box ?? this.first(), this.space));
	}

	private set(box: Box) {
		this.box = box;
		const { style } = this.element;
		style.transform = `translate(${box.left}px, ${box.top}px)`;
		style.width = `${box.width}px`;
		style.height = `${box.height}px`;
	}

	private lift() {
		const { element, root, kept } = this;
		const touch = coarse();
		const view = touch ? keyboardViewport.read() : null;
		const high = view ? keyboardViewport.full : window.innerHeight;
		// One writes in the text: two things at the bottom are too many. With the
		// focus nowhere the keyboard is on its way out, and this one stays.
		const away =
			Boolean(view?.open) &&
			!this.focused &&
			Boolean(document.activeElement?.matches(WRITES));
		element.toggleAttribute("data-away", away);
		element.toggleAttribute("data-keyboard", Boolean(view?.open));
		const seen = view?.height ?? window.innerHeight;
		const height = Math.round(
			Math.min((high * kept.height) / 100, (seen * SHEET.most) / 100),
		);
		this.percent = Math.round(kept.height);
		element.style.height = `${height}px`;
		element.style.top = `${Math.round((view?.top ?? 0) + seen - height)}px`;
		// With the keyboard below it, where that lies over the page.
		const top = (view?.top ?? 0) + seen - height;
		const covers = Math.max(height, Math.round(window.innerHeight - top));
		root.style.setProperty("--fo-side-high", away ? "0px" : `${covers}px`);
		root.toggleAttribute(
			"data-side-covers",
			!away && top - root.getBoundingClientRect().top < COVERS_ALL,
		);
		// iOS moves the page up to show the field, which is in view already.
		const page = document.documentElement;
		if (
			view?.open &&
			this.focused &&
			view.top > 0 &&
			page.scrollHeight <= page.clientHeight + 1
		)
			window.scrollTo(0, 0);
	}

	private save() {
		try {
			window.localStorage.setItem(keyOf(this.name), JSON.stringify(this.kept));
		} catch {
			// Then it is forgotten when the page closes.
		}
	}

	/* ---------------------------- what one does ---------------------------- */

	/** Docked, or not. */
	toggle() {
		this.kept.docked = this.look !== "docked";
		this.save();
		this.place();
	}

	/** Back to how large it was at first. */
	reset() {
		if (this.look === "docked") this.kept.width = DOCKED.first;
		else if (this.look === "floating") {
			const { left, top, width } = this.box;
			const first = { width: FLOATING.width, height: FLOATING.height };
			// On the right it stays at the right.
			this.kept.box = inside(
				{ left: left + width - first.width, top, ...first },
				this.space,
			);
		}
		this.save();
		this.place();
	}

	/** With the keys. */
	widen(by: number) {
		this.kept.width = between(DOCKED.least, this.width + by, this.most);
		this.save();
		this.place();
	}

	/** Of the screen, in percent; it moves there. */
	raise(percent: number) {
		const before = this.element.offsetHeight;
		this.kept.height = between(SHEET.least, percent, SHEET.most);
		this.save();
		this.place();
		const { inner } = this;
		const by = this.element.offsetHeight - before;
		if (!inner || !by || still()) return;
		inner.style.transition = "none";
		inner.style.transform = `translateY(${by}px)`;
		inner.getBoundingClientRect();
		inner.style.transition = "";
		inner.style.transform = "";
	}

	/** A tap on the grip. */
	flip() {
		const { height } = this.kept;
		const middle = (SHEET.first + SHEET.most) / 2;
		this.raise(height < middle ? SHEET.most : SHEET.first);
	}

	/** By its row at the top. */
	move(event: PressEvent<HTMLElement>) {
		if (this.look !== "floating") return;
		const { box } = this;
		this.drag(event, (x, y) => {
			this.kept.box = inside(
				{ ...box, left: box.left + x, top: box.top + y },
				this.space,
			);
		});
	}

	/** By an edge or a corner. */
	resize(event: PressEvent<HTMLElement>, edge: Edge) {
		if (this.look === "docked") {
			const { width } = this;
			this.drag(event, (x) => {
				this.kept.width = between(DOCKED.least, width - x, this.most);
			});
			return;
		}
		const { box } = this;
		this.drag(event, (x, y) => {
			this.kept.box = resized(box, edge, x, y, this.space);
		});
	}

	/** By the grip: however far down, it does not close. */
	pull(event: PressEvent<HTMLElement>) {
		const high = coarse() ? keyboardViewport.full : window.innerHeight;
		const before = (this.element.offsetHeight / high) * 100;
		this.drag(
			event,
			(_, y) => {
				this.kept.height = between(
					SHEET.least,
					before - (y / high) * 100,
					SHEET.most,
				);
			},
			() => this.flip(),
		);
	}

	private drag(
		event: PressEvent<HTMLElement>,
		to: (x: number, y: number) => void,
		tapped?: () => void,
	) {
		const { currentTarget: handle, pointerId, clientX, clientY } = event;
		if (event.button !== 0) return;
		let going = false;
		let asked = 0;
		let x = 0;
		let y = 0;
		const follow = () => {
			asked = 0;
			if (this.ended) return;
			to(x, y);
			this.place();
		};
		const onMove = (next: PointerEvent) => {
			if (next.pointerId !== pointerId) return;
			x = next.clientX - clientX;
			y = next.clientY - clientY;
			if (!going && Math.hypot(x, y) < 4) return;
			going = true;
			this.element.dataset.held = "";
			asked ||= requestAnimationFrame(follow);
		};
		const onEnd = (next: PointerEvent) => {
			if (next.pointerId !== pointerId) return;
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onEnd);
			window.removeEventListener("pointercancel", onEnd);
			delete this.element.dataset.held;
			delete handle.dataset.pressed;
			if (asked) {
				cancelAnimationFrame(asked);
				follow();
			}
			if (going) this.save();
			else if (next.type === "pointerup") tapped?.();
		};
		handle.dataset.pressed = "";
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onEnd);
		window.addEventListener("pointercancel", onEnd);
	}
}
