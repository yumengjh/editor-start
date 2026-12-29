import {
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useRuntime } from "./context";
import { SCROLLER_SELECTOR, scrollport } from "./virtual/blockGeometry";

interface Position {
	left: number;
	top: number;
}

/**
 * Keeps a floating toolbar above the `frame` of a selected block, inside the
 * visible part of the editor; null while there is no room. With `below`, it
 * goes under a frame that leaves no room over it: for frames that are small
 * and may be anywhere.
 */
export function useBlockToolbar(
	id: string,
	frameSelector: string,
	below = false,
): [RefObject<HTMLDivElement | null>, Position | null] {
	const { root } = useRuntime();
	const ref = useRef<HTMLDivElement>(null);
	const [pos, setPos] = useState<Position | null>(null);

	const place = useCallback(() => {
		const bar = ref.current;
		const frame = root.current?.querySelector<HTMLElement>(
			`.fo-blk[data-block-id="${CSS.escape(id)}"] ${frameSelector}`,
		);
		if (!bar || !frame) return setPos(null);
		const scroller = frame.closest<HTMLElement>(SCROLLER_SELECTOR);
		const port = scroller
			? scrollport(scroller)
			: { top: 0, bottom: window.innerHeight };
		const min = Math.max(0, port.top) + 8;
		const max = Math.min(window.innerHeight, port.bottom) - 8;
		const rect = frame.getBoundingClientRect();
		const height = bar.offsetHeight;
		let top = Math.max(rect.top - height - 8, min);
		if (below) {
			// Clear of the frame's handles, which stick out of it.
			top = rect.top - height - 14;
			if (top < min) top = rect.bottom + 14;
			if (top + height > max) top = max - height;
			if (rect.bottom < min || rect.top > max) return setPos(null);
		} else if (top + height > Math.min(rect.bottom, max)) return setPos(null);
		const left = rect.left + rect.width / 2 - bar.offsetWidth / 2;
		const next = {
			top,
			left: Math.max(
				8,
				Math.min(left, window.innerWidth - bar.offsetWidth - 8),
			),
		};
		setPos((old) =>
			old?.left === next.left && old.top === next.top ? old : next,
		);
	}, [id, root, frameSelector, below]);

	// Also after every render: the block or the toolbar may have changed size.
	useLayoutEffect(place);
	useEffect(() => {
		const observer = new ResizeObserver(place);
		const element = root.current?.querySelector(
			`.fo-blk[data-block-id="${CSS.escape(id)}"]`,
		);
		if (element) observer.observe(element);
		// A panel beside the document moves it without another size of its own.
		const scroller = element?.closest(SCROLLER_SELECTOR);
		if (scroller) observer.observe(scroller);
		document.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		return () => {
			observer.disconnect();
			document.removeEventListener("scroll", place, true);
			window.removeEventListener("resize", place);
		};
	}, [id, root, place]);

	return [ref, pos];
}
