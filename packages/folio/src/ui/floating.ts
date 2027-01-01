import {
	createElement,
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

export interface Anchor {
	left: number;
	top: number;
	bottom: number;
	width?: number;
	/** The button it opens from: what a skin may let it grow out of. */
	button?: Pick<DOMRect, "left" | "top" | "width" | "height">;
	/**
	 * Where its right side goes when there is no room to the right of `left`.
	 * Without room on either side it goes under the button, over the menu that
	 * the button is in.
	 */
	before?: number;
	/** How far down the pointer is: the first thing to pick in it goes there. */
	at?: number;
	/** Of what is in it: with another one it is placed anew. */
	key?: string;
}

/** Opens under the button, in line with its left side. */
export function buttonAnchor(el: Element): Anchor {
	const button = el.getBoundingClientRect();
	const { left, top, bottom } = button;
	return { left, top, bottom, button };
}

/** Top of the keyboard toolbar while it shows: menus stay above it. */
let dockTop: number | null = null;
export const setDockTop = (top: number | null) => {
	dockTop = top;
};

/**
 * Position a floating element next to an anchor rect, flipping above / below
 * and clamping to the viewport.
 *
 * A skin's stylesheet has a say in what opens from a button: `--fo-gap` (px)
 * between the two and `--fo-align: center`. It finds the middle of the button
 * as the element's `transform-origin`, and the button's size against its own in
 * `--fo-from`, to let it grow from there. `data-side` says where it went:
 * `above` or `below`.
 */
export function useFloating(
	ref: RefObject<HTMLElement | null>,
	anchor: Anchor | null,
	options: {
		placement?: "below" | "above";
		align?: "start" | "center";
		offset?: number;
		/** Next to its button, not under it: the skin does not move it. */
		beside?: boolean;
	} = {},
) {
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
	const {
		placement = "below",
		align = "start",
		offset = 6,
		beside = false,
	} = options;
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el || !anchor) {
			setPos(null);
			return;
		}
		const from = dockTop === null ? 0 : (window.visualViewport?.offsetTop ?? 0);
		const vh = dockTop ?? window.innerHeight;
		// Little is left above a phone keyboard: a menu takes the larger side of
		// the caret and scrolls, so what is being typed stays in view.
		if (el.classList.contains("fo-menu"))
			el.style.maxHeight =
				dockTop === null || beside
					? ""
					: `min(22rem, ${Math.max(120, vh - 8 - anchor.bottom - offset, anchor.top - offset - from - 8)}px)`;
		/** Lower than its style sheet has it, where the screen is. */
		const fit = (room: number) => {
			if (el.offsetHeight > room) el.style.maxHeight = `${room}px`;
		};
		if (beside) fit(vh - from - 16);
		const w = el.offsetWidth;
		const vw = window.innerWidth;
		const { button } = anchor;
		const skin = getComputedStyle(el);
		const under = beside ? undefined : button;
		const gap =
			(under && Number.parseFloat(skin.getPropertyValue("--fo-gap"))) || offset;
		const centered =
			under && skin.getPropertyValue("--fo-align").trim() === "center";
		let left = centered
			? under.left + under.width / 2 - w / 2
			: align === "center"
				? anchor.left + (anchor.width ?? 0) / 2 - w / 2
				: anchor.left;
		let start = anchor.bottom;
		let { at } = anchor;
		if (anchor.before !== undefined && left + w > vw - 8) {
			if (anchor.before - w >= 8) left = anchor.before - w;
			else if (button) {
				left = button.left + 12;
				start = button.top + button.height + 4;
				at = undefined;
				// Too little below the button: as high as it takes, over it.
				if (vh - 8 - start >= 160) fit(vh - 8 - start);
			}
		}
		// A panel does not go over its own button: it scrolls.
		if (under && el.classList.contains("fo-panel")) {
			const room = vh - 8 - start - gap;
			if (room >= 160) fit(room);
		}
		const h = el.offsetHeight;
		left = Math.max(8, Math.min(left, vw - w - 8));
		let top: number;
		const below = start + gap;
		const above = anchor.top - gap - h;
		if (placement === "below")
			top = below + h > vh - 8 && above >= from + 8 ? above : below;
		else top = above < 8 ? below : above;
		const first =
			at === undefined
				? null
				: el.querySelector<HTMLElement>('[role="menuitem"]');
		if (at !== undefined && first)
			top = at - el.clientTop - first.offsetTop - first.offsetHeight / 2;
		// No further from there than it takes to be on the screen.
		top = Math.max(from + 8, Math.min(top, vh - h - 8));
		const x = button
			? button.left + button.width / 2
			: anchor.left + (anchor.width ?? 0) / 2;
		const y = button
			? button.top + button.height / 2
			: (anchor.top + anchor.bottom) / 2;
		el.style.transformOrigin = `${x - left}px ${y - top}px`;
		el.style.setProperty(
			"--fo-from",
			`${Math.min(0.5, Math.max(0.16, (button?.width ?? 0) / w))}`,
		);
		el.dataset.side = top + h <= anchor.top ? "above" : "below";
		setPos({ left, top });
	}, [ref, anchor, placement, align, offset, beside]);
	return pos;
}

/**
 * Render a floating element into the instance's layer. Where the skin sets
 * `--fo-leave` (ms), a copy stays behind for that long when it closes, marked
 * `data-leaving`, for the stylesheet to move out. The element itself is gone at
 * once, so nothing waits for the animation.
 */
export const floatingPortal = (
	of: RefObject<HTMLElement | null>,
	node: ReactNode,
	layer: HTMLElement,
) => createPortal(createElement(Leaving, { of, layer }, node), layer);

/** The same around an element that is in the layer already. */
export function Leaving(props: {
	of: RefObject<HTMLElement | null>;
	layer: HTMLElement;
	children?: ReactNode;
}) {
	const { of, layer } = props;
	const copy = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => {
		// React's strict mode takes every effect back once at the start.
		copy.current?.remove();
		return () => {
			copy.current = of.current && leaveCopy(of.current, layer);
		};
	}, [of, layer]);
	return props.children;
}

function leaveCopy(el: HTMLElement, layer: HTMLElement): HTMLElement | null {
	const now = getComputedStyle(el);
	const time = Number.parseFloat(now.getPropertyValue("--fo-leave"));
	if (!(time > 0) || now.visibility === "hidden") return null;
	const copy = el.cloneNode(true) as HTMLElement;
	copy.inert = true;
	copy.setAttribute("aria-hidden", "true");
	copy.removeAttribute("role");
	// It starts from how it looks right now, however far it had opened.
	copy.style.pointerEvents = "none";
	copy.style.animation = "none";
	copy.style.transform = now.transform;
	copy.style.opacity = now.opacity;
	layer.append(copy);
	const parts = [el, ...el.querySelectorAll("*")];
	for (const [i, part] of [copy, ...copy.querySelectorAll("*")].entries())
		if (parts[i].scrollTop) part.scrollTop = parts[i].scrollTop;
	copy.getBoundingClientRect();
	copy.dataset.leaving = "";
	copy.style.transform = "";
	copy.style.opacity = "";
	setTimeout(() => copy.remove(), time);
	return copy;
}

/** Menus that are open, by where they were opened from. */
const opened = new Map<Element, Element>();

/** A press in this menu does not close the panel that its button is in. */
export function useOpenedFrom(
	menu: RefObject<HTMLElement | null>,
	from: Element,
) {
	useLayoutEffect(() => {
		const el = menu.current;
		if (!el) return;
		opened.set(el, from);
		return () => {
			opened.delete(el);
		};
	}, [menu, from]);
}

/** Call `onClose` on a mousedown outside `ref` or on Escape. */
export function useDismiss(
	ref: RefObject<HTMLElement | null>,
	onClose: (press?: MouseEvent) => void,
	active = true,
	except?: RefObject<HTMLElement | null>,
) {
	useEffect(() => {
		if (!active) return;
		const down = (e: MouseEvent) => {
			const target = e.target as Node;
			if (except?.current?.contains(target)) return;
			const el = ref.current;
			if (!el || el.contains(target)) return;
			for (const [menu, from] of opened)
				if (menu.contains(target) && el.contains(from)) return;
			onClose(e);
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		document.addEventListener("mousedown", down, true);
		document.addEventListener("keydown", key);
		return () => {
			document.removeEventListener("mousedown", down, true);
			document.removeEventListener("keydown", key);
		};
	}, [ref, onClose, active, except]);
}
