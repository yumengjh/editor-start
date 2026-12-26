import { scrollRoom } from "../../dom/scrollRoom";

const ROWS = ".fo-blocks .fo-blk, .fo-preview > *";

/** What scrolls the text: the editor, something around it, or the page. */
function portOf(root: HTMLElement): HTMLElement {
	let element = root.querySelector<HTMLElement>("[data-scroller]");
	for (; element; element = element.parentElement)
		if (
			element.scrollHeight > element.clientHeight + 1 &&
			/auto|scroll/.test(getComputedStyle(element).overflowY)
		)
			return element;
	return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}

/**
 * The text is about to get wider or narrower, and its lines break elsewhere:
 * what comes back puts the paragraph one was reading where it was.
 */
export function holdView(root: HTMLElement): () => void {
	const port = portOf(root);
	// At the top, that is what one was looking at.
	if (port.scrollTop <= 1) return () => {};
	const isPage = port === document.scrollingElement;
	const box = port.getBoundingClientRect();
	const top = (isPage ? 0 : box.top) + scrollRoom(port).top;
	const bottom = isPage ? window.innerHeight : box.bottom;
	let row: Element | null = null;
	let at = 0;
	for (const each of root.querySelectorAll(ROWS)) {
		const rect = each.getBoundingClientRect();
		if (!rect.height || rect.bottom <= top) continue;
		if (row && rect.top >= bottom) break;
		row = each;
		at = rect.top;
		// The first that begins in view, or the one that fills it.
		if (rect.top >= top - 1) break;
	}
	if (!row) return () => {};
	const kept = row;
	const put = () => {
		if (!kept.isConnected) return;
		const by = kept.getBoundingClientRect().top - at;
		if (Math.abs(by) >= 1)
			port.scrollTo({ top: port.scrollTop + by, behavior: "instant" });
	};
	return () => {
		put();
		// Rows of a long text are measured, and moved, after this.
		requestAnimationFrame(put);
	};
}
