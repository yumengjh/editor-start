import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

export interface Anchor {
	left: number;
	top: number;
	bottom: number;
	width?: number;
}

/** Top of the keyboard toolbar while it shows: menus stay above it. */
let dockTop: number | null = null;
export const setDockTop = (top: number | null) => {
	dockTop = top;
};

/**
 * Position a floating element next to an anchor rect, flipping above / below
 * and clamping to the viewport.
 */
export function useFloating(
	ref: RefObject<HTMLElement | null>,
	anchor: Anchor | null,
	options: {
		placement?: "below" | "above";
		align?: "start" | "center";
		offset?: number;
	} = {},
) {
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
	const { placement = "below", align = "start", offset = 6 } = options;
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
				dockTop === null
					? ""
					: `min(22rem, ${Math.max(120, vh - 8 - anchor.bottom - offset, anchor.top - offset - from - 8)}px)`;
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		const vw = window.innerWidth;
		let left =
			align === "center"
				? anchor.left + (anchor.width ?? 0) / 2 - w / 2
				: anchor.left;
		left = Math.max(8, Math.min(left, vw - w - 8));
		let top: number;
		const below = anchor.bottom + offset;
		const above = anchor.top - offset - h;
		if (placement === "below")
			top = below + h > vh - 8 && above >= from + 8 ? above : below;
		else top = above < 8 ? below : above;
		top = Math.max(from + 8, Math.min(top, vh - h - 8));
		setPos({ left, top });
	}, [ref, anchor, placement, align, offset]);
	return pos;
}

/** Call `onClose` on a mousedown outside `ref` or on Escape. */
export function useDismiss(
	ref: RefObject<HTMLElement | null>,
	onClose: () => void,
	active = true,
	except?: RefObject<HTMLElement | null>,
) {
	useEffect(() => {
		if (!active) return;
		const down = (e: MouseEvent) => {
			const target = e.target as Node;
			if (except?.current?.contains(target)) return;
			if (ref.current && !ref.current.contains(target)) onClose();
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
