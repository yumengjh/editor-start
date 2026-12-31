import type { PointerEvent as ReactPointerEvent } from "react";

/*
 * One finger for all of it, as on iOS: it holds the button until the menu is
 * there, goes on to an item without being lifted, and lets go of it. What is
 * under it is lit, by one light that glides from item to item.
 */

/** How far a finger may shake and still be at rest. */
const STILL = 8;

/** The finger that opened a menu by holding its button, and is still down. */
let held: { id: number; x: number; y: number } | null = null;

let quietUntil = 0;
/** What the browser makes of a finger that did its work already: no click. */
function swallow() {
	quietUntil = performance.now() + 400;
	document.addEventListener("click", stopClick, true);
	// The next press is meant.
	document.addEventListener("pointerdown", () => (quietUntil = 0), {
		capture: true,
		once: true,
	});
}
function stopClick(e: MouseEvent) {
	if (performance.now() > quietUntil)
		document.removeEventListener("click", stopClick, true);
	else if (e.isTrusted) {
		e.preventDefault();
		e.stopPropagation();
	}
}

/** Calls for one pointer until it is lifted or taken away. */
function follow(
	id: number,
	on: { move(e: PointerEvent): void; end(e: PointerEvent): void },
) {
	const move = (e: PointerEvent) => {
		if (e.pointerId === id) on.move(e);
	};
	const end = (e: PointerEvent) => {
		if (e.pointerId !== id) return;
		stop();
		on.end(e);
	};
	const stop = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", end);
		window.removeEventListener("pointercancel", end);
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", end);
	window.addEventListener("pointercancel", end);
	return stop;
}

/** For the button of a menu: held, or left with the finger down, it opens too. */
export function hold(e: ReactPointerEvent<HTMLElement>, open: () => void) {
	if (e.button || !e.isPrimary) return;
	const { pointerId: id, clientX, clientY } = e;
	const button = e.currentTarget;
	let opened = false;
	const finger = { id, x: clientX, y: clientY };
	const long = () => {
		window.clearTimeout(timer);
		if (opened || !button.isConnected) return;
		opened = true;
		held = finger;
		open();
	};
	const timer = window.setTimeout(long, 200);
	follow(id, {
		move(e) {
			finger.x = e.clientX;
			finger.y = e.clientY;
			if (Math.hypot(e.clientX - clientX, e.clientY - clientY) > 10) long();
		},
		end() {
			window.clearTimeout(timer);
			if (held === finger) held = null;
			if (opened) swallow();
		},
	});
}

/** Pulled like rubber: the further, the harder. */
const rubber = (v: number, most: number) =>
	(v * most) / (Math.abs(v) + most * 1.6);

interface Slide {
	/** The glass. */
	root: HTMLElement;
	/** What scrolls in it. */
	scroller: HTMLElement;
	/** What holds the items and the two lights. */
	menu: HTMLElement;
	/** One as a row has it, one as a tile. */
	lights: [HTMLElement, HTMLElement];
	/** Which are the items, and which of them are rows and tiles. */
	items?: string;
	rows?: string;
	tiles?: string;
	/** How much larger than a tile its light is, on each side. */
	around?: number;
	/** It stands on its button instead of covering it. */
	stands?: boolean;
	/** One that is down already, and goes on to the items. */
	finger?: { id: number; x: number; y: number } | null;
}

/** For an open menu, or another panel with items. Returns what ends it. */
export function slide(
	{
		root,
		scroller,
		menu,
		lights: [row, tile],
		items = "[role^=menuitem]",
		rows = ".ui-item",
		tiles = ".ui-menu-tile",
		around = 0,
		stands = false,
		finger = held,
	}: Slide,
	tick?: () => void,
) {
	const lights = [row, tile];
	/** From the corner of the menu, however deep it lies. */
	const placeOf = (item: HTMLElement) => {
		let [x, y] = [0, 0];
		let el: HTMLElement | null = item;
		while (el && el !== menu) {
			x += el.offsetLeft;
			y += el.offsetTop;
			el = el.offsetParent as HTMLElement | null;
		}
		return { x, y };
	};
	let lit: HTMLElement | null = null;
	let stop: (() => void) | null = null;

	const itemAt = (x: number, y: number) => {
		for (const el of document.elementsFromPoint(x, y)) {
			const item = el.closest<HTMLButtonElement>(items);
			if (item && menu.contains(item) && !item.disabled) return item;
		}
		return null;
	};

	/**
	 * The lights are two, as a row and a tile have other corners: always in the
	 * same place, and one of them is seen.
	 */
	const light = (item: HTMLElement | null) => {
		if (item === lit) return;
		const fresh = !lit;
		lit?.removeAttribute("data-lit");
		lit = item;
		lit?.setAttribute("data-lit", "");
		const isTile = Boolean(item?.matches(tiles));
		for (const each of lights)
			each.toggleAttribute(
				"data-on",
				Boolean(item) && isTile === (each === tile),
			);
		if (!item) return;
		const { x, y } = placeOf(item);
		for (const each of lights) {
			const like = menu.querySelector<HTMLElement>(
				each === tile ? tiles : rows,
			);
			const more = each === tile ? 2 * around : 0;
			const w = (like ?? item).offsetWidth + more;
			const h = (like ?? item).offsetHeight + more;
			each.style.width = `${w}px`;
			each.style.height = `${h}px`;
			// It lights up where the finger lands, and glides only from there on.
			if (fresh) each.style.transitionProperty = "opacity";
			each.style.transform = `translate(${x - more / 2}px, ${y - more / 2}px) scale(${(item.offsetWidth + more) / w}, ${(item.offsetHeight + more) / h})`;
			if (fresh) {
				each.getBoundingClientRect();
				each.style.transitionProperty = "";
			}
		}
	};

	/** Between two items the last one stays lit; outside of the menu none is. */
	const trace = (x: number, y: number) => {
		const box = root.getBoundingClientRect();
		const inside =
			x > box.left && x < box.right && y > box.top && y < box.bottom;
		const before = lit;
		light(inside ? (itemAt(x, y) ?? lit) : null);
		if (!lit) return before;
		const under = lit.getBoundingClientRect();
		const sx = ((x - under.left) / under.width) * lit.offsetWidth;
		const sy =
			Math.max(0, Math.min(1, (y - under.top) / under.height)) *
			lit.offsetHeight;
		for (const each of lights)
			(each.firstElementChild as HTMLElement).style.transform =
				`translate(${sx}px, ${sy}px)`;
		return before;
	};

	/** Past its edge the glass gives way, and springs back when it is let go. */
	const pull = (x: number, y: number) => {
		const { offsetLeft, offsetTop, offsetWidth: w, offsetHeight: h } = root;
		const at = root.offsetParent?.getBoundingClientRect();
		const left = offsetLeft + (at?.left ?? 0);
		const top = offsetTop + (at?.top ?? 0);
		const past = (v: number, from: number, to: number) =>
			v < from ? v - from : v > to ? v - to : 0;
		const dx = rubber(past(x, left, left + w), 34);
		// One that stands on its button does not give way to it.
		const down = past(y, top, top + h);
		const dy = rubber(stands ? Math.min(0, down) : down, 46);
		if (!dx && !dy) {
			// At once, not springing: the item under the finger is read off it.
			root.style.transform = "";
			return;
		}
		const wide = 1 + (Math.abs(dx) / w) * 0.5 - (Math.abs(dy) / h) * 0.25;
		const high = 1 + (Math.abs(dy) / h) * 0.8 - (Math.abs(dx) / w) * 0.15;
		// Out of the middle of its top, or of its foot, whatever its own origin is: that one
		// stays, or letting go would make it jump.
		const [ox, oy] = getComputedStyle(root)
			.transformOrigin.split(" ")
			.map(Number.parseFloat);
		root.setAttribute("data-held", "");
		root.style.transform = `translate(${dx * 0.6 + (w / 2 - ox) * (1 - wide)}px, ${dy * 0.5 + ((stands ? h : 0) - oy) * (1 - high)}px) scale(${wide}, ${high})`;
	};
	const release = () => {
		root.removeAttribute("data-held");
		root.style.transform = "";
	};

	/** One finger from here on: over the items, past the edge, and what it lets go of. */
	const begin = (id: number, x: number, y: number, moves: boolean) => {
		stop?.();
		let slid = false;
		stop = follow(id, {
			move(e) {
				if (Math.hypot(e.clientX - x, e.clientY - y) > STILL) slid = true;
				if (!slid || !moves) return;
				// First back into shape, or the item would be read off a stretched menu.
				pull(e.clientX, e.clientY);
				const before = trace(e.clientX, e.clientY);
				if (lit && lit !== before) tick?.();
			},
			end(e) {
				stop = null;
				const item = e.type === "pointerup" && slid && moves ? lit : null;
				release();
				light(null);
				if (slid && moves) swallow();
				item?.click();
			},
		});
	};

	const down = (e: PointerEvent) => {
		if (e.button || !e.isPrimary || !itemAt(e.clientX, e.clientY)) return;
		trace(e.clientX, e.clientY);
		// One that scrolls is scrolled by a finger; a mouse has its wheel.
		begin(
			e.pointerId,
			e.clientX,
			e.clientY,
			e.pointerType !== "touch" || !scrolls(),
		);
	};
	const hover = (e: PointerEvent) => {
		if (e.pointerType === "mouse" && !e.buttons) trace(e.clientX, e.clientY);
	};
	const leave = (e: PointerEvent) => {
		if (e.pointerType === "mouse" && !e.buttons) light(null);
	};
	const scrolls = () => scroller.scrollHeight > scroller.clientHeight + 1;
	// The browser asks before the finger is down whether it may scroll here.
	const size = new ResizeObserver(() =>
		scroller.toggleAttribute("data-still", !scrolls()),
	);
	size.observe(scroller);
	size.observe(menu);
	menu.setAttribute("data-slides", "");
	menu.addEventListener("pointerdown", down);
	menu.addEventListener("pointermove", hover);
	menu.addEventListener("pointerleave", leave);
	if (finger) begin(finger.id, finger.x, finger.y, true);

	return () => {
		size.disconnect();
		stop?.();
		release();
		light(null);
		menu.removeEventListener("pointerdown", down);
		menu.removeEventListener("pointermove", hover);
		menu.removeEventListener("pointerleave", leave);
	};
}
