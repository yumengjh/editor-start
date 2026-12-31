import {
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useRef,
} from "react";
import type { PanelFinger } from "../../options";

/** Held this long, a button opens its panel without being let go of. */
const HOLD_MS = 200;
/** So does a finger that leaves it upwards, to where the panel will be. */
const LEAVES = 10;

let finger: PanelFinger | null = null;
/** The finger that opened a panel by holding its button, and is still down. */
export const heldFinger = () => finger;

/**
 * For a button of the toolbar that opens a panel. Sideways the strip is still
 * scrolled from it, and downwards the keyboard is still put away.
 */
export function useHold(
	open: () => void,
	/** Whether its panel is open; undefined for a button without one. */
	expanded: boolean | undefined,
) {
	const has = expanded !== undefined;
	const button = useRef<HTMLButtonElement>(null);
	/** It has opened: the click that follows would close it again. */
	const opened = useRef(false);
	const run = useRef(open);
	run.current = open;

	// The strip must not be scrolled by a finger that chooses. Always there: a
	// browser asks before the first move whether anyone would stop it. Also once
	// the panel is open, as the finger is still down then.
	useEffect(() => {
		const el = button.current;
		if (!el || !has) return;
		const onMove = (e: TouchEvent) => {
			if (finger && e.cancelable) e.preventDefault();
		};
		el.addEventListener("touchmove", onMove, { passive: false });
		return () => el.removeEventListener("touchmove", onMove);
	}, [has]);

	const onPointerDown = (e: ReactPointerEvent) => {
		opened.current = false;
		if (expanded !== false || e.pointerType === "mouse" || !e.isPrimary) return;
		const { pointerId: id, clientX, clientY } = e;
		const own: PanelFinger = { id, x: clientX, y: clientY };
		const hold = () => {
			window.clearTimeout(timer);
			if (opened.current || !button.current) return;
			opened.current = true;
			finger = own;
			run.current();
		};
		const timer = window.setTimeout(hold, HOLD_MS);
		const move = (e: PointerEvent) => {
			if (e.pointerId !== id) return;
			own.x = e.clientX;
			own.y = e.clientY;
			if (finger === own) return;
			const [x, y] = [Math.abs(own.x - clientX), clientY - own.y];
			if (y > LEAVES && y > x) hold();
			else if (Math.max(x, -y) > LEAVES) window.clearTimeout(timer);
		};
		const end = (e: PointerEvent) => {
			if (e.pointerId !== id) return;
			window.clearTimeout(timer);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			if (finger === own) finger = null;
			window.setTimeout(() => {
				opened.current = false;
			}, 400);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
	};
	return { button, onPointerDown, justOpened: () => opened.current };
}
