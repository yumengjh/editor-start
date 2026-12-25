import type { PointerEvent as ReactPointerEvent } from "react";
import type { Point } from "./view";

export const SMALLEST_IMAGE = 80;
/** Widths in percent that it stops at for a moment. */
const STOPS = [25, 50, 75, 100];
const STOP_WITHIN = 1.5;

/** A width in pixels as percent of the room there is. */
export function percentOf(width: number, room: number): number {
	const least = Math.min(room, SMALLEST_IMAGE);
	const percent = (Math.min(room, Math.max(least, width)) / room) * 100;
	const stop = STOPS.find((each) => Math.abs(each - percent) <= STOP_WITHIN);
	return stop ?? Math.max(1, Math.round(percent));
}

interface Resize {
	/** The side of the handle: 1 right, -1 left; 0 for two fingers on the image. */
	side: 1 | -1 | 0;
	/** It grows on both sides at once. */
	centered: boolean;
	/** In pixels, now and at most. */
	width: number;
	room: number;
	onChange(percent: number): void;
	/** Null when it did not change after all. */
	onEnd(percent: number | null): void;
}

/** Resize an image from a press on it, or on a handle. Returns what stops it. */
export function startResize(
	e: ReactPointerEvent,
	{ side, centered, width, room, onChange, onEnd }: Resize,
): () => void {
	const at = (ev: { clientX: number; clientY: number }): Point => ({
		x: ev.clientX,
		y: ev.clientY,
	});
	const start = at(e);
	const pointers = new Map<number, Point>([[e.pointerId, start]]);
	const apart = () => {
		const [a, b] = pointers.values();
		return b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 0;
	};
	let between = 0;
	let percent: number | null = null;

	const onDown = (ev: PointerEvent) => {
		if (side || ev.pointerType !== "touch" || pointers.size > 1) return;
		pointers.set(ev.pointerId, at(ev));
		// The second finger may be beside a small image.
		ev.stopPropagation();
		between = apart();
	};
	const onMove = (ev: PointerEvent) => {
		if (!pointers.has(ev.pointerId)) return;
		pointers.set(ev.pointerId, at(ev));
		let next: number;
		if (side) next = width + (ev.clientX - start.x) * side * (centered ? 2 : 1);
		else if (between) next = (width * apart()) / between;
		else return;
		percent = percentOf(next, room);
		onChange(percent);
	};
	const onUp = (ev: PointerEvent) => {
		if (!pointers.has(ev.pointerId)) return;
		stop();
		onEnd(percent);
	};
	const onCancel = (ev: PointerEvent) => {
		if (!pointers.has(ev.pointerId)) return;
		// The page scrolls, or a call comes in: as if it had not begun.
		stop();
		onEnd(null);
	};
	// Two fingers are for the image, not for scrolling or zooming the page.
	const onTouch = (ev: TouchEvent) => {
		if ((side || ev.touches.length > 1) && ev.cancelable) ev.preventDefault();
	};
	const touches = { passive: false, capture: true };
	window.addEventListener("pointerdown", onDown, true);
	window.addEventListener("pointermove", onMove);
	window.addEventListener("pointerup", onUp);
	window.addEventListener("pointercancel", onCancel);
	if (e.pointerType === "touch") {
		window.addEventListener("touchstart", onTouch, touches);
		window.addEventListener("touchmove", onTouch, touches);
	}
	const stop = () => {
		window.removeEventListener("pointerdown", onDown, true);
		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
		window.removeEventListener("pointercancel", onCancel);
		window.removeEventListener("touchstart", onTouch, touches);
		window.removeEventListener("touchmove", onTouch, touches);
	};
	return stop;
}
