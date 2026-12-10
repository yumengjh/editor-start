/**
 * Where a sectioned rendering scrolls: an element with its own scrollbar, or
 * the page itself. The windowing (previewWindow.ts) reads and writes the
 * scroll position only through this.
 */
export interface ScrollPort {
	/** Current scroll offset, px. */
	scrollTop(): number;
	/** Top of the visible area in client (viewport) coordinates, px. */
	viewTop(): number;
	/** Height of the visible area, px. */
	viewHeight(): number;
	/** Scroll to `top` at once (no smooth scrolling). */
	scrollTo(top: number): void;
	/** Call `onScroll` on scrolling and `onResize` when the visible area changes size; returns the cleanup. */
	listen(onScroll: () => void, onResize: () => void): () => void;
}

/** An element that scrolls its content (`overflow: auto`). */
export function elementPort(element: HTMLElement): ScrollPort {
	return {
		scrollTop: () => element.scrollTop,
		viewTop: () => element.getBoundingClientRect().top + element.clientTop,
		viewHeight: () => element.clientHeight,
		scrollTo: (top) => element.scrollTo({ top, behavior: "instant" }),
		listen(onScroll, onResize) {
			element.addEventListener("scroll", onScroll, { passive: true });
			const observer =
				typeof ResizeObserver === "function"
					? new ResizeObserver(() => onResize())
					: null;
			observer?.observe(element);
			return () => {
				element.removeEventListener("scroll", onScroll);
				observer?.disconnect();
			};
		},
	};
}

/** The page: the document scrolls in the window. */
export function windowPort(view: Window): ScrollPort {
	const root = () =>
		view.document.scrollingElement ?? view.document.documentElement;
	return {
		scrollTop: () => root().scrollTop,
		viewTop: () => 0,
		viewHeight: () =>
			view.document.documentElement.clientHeight || view.innerHeight,
		scrollTo: (top) => view.scrollTo({ top, behavior: "instant" }),
		listen(onScroll, onResize) {
			view.addEventListener("scroll", onScroll, { passive: true });
			view.addEventListener("resize", onResize);
			return () => {
				view.removeEventListener("scroll", onScroll);
				view.removeEventListener("resize", onResize);
			};
		},
	};
}
