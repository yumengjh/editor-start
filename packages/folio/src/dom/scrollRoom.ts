/**
 * What stays free above and below the text of a scroller, for controls that
 * lie over it: the page's `scroll-padding`. The browser keeps to it in
 * `scrollIntoView()`; whoever works out a scroll position has to as well.
 */
export interface ScrollRoom {
	top: number;
	bottom: number;
}

export const NO_ROOM: ScrollRoom = { top: 0, bottom: 0 };

export function scrollRoom(scroller: Element): ScrollRoom {
	const style = getComputedStyle(scroller);
	return {
		top: Number.parseFloat(style.scrollPaddingTop) || 0,
		bottom: Number.parseFloat(style.scrollPaddingBottom) || 0,
	};
}
