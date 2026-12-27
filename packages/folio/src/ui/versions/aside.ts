/** The place in a long line that changed is not to the right of what one sees. */
export function bringAside(within: HTMLElement) {
	const scroller = within.closest<HTMLElement>(
		".fo-versions-code, .fo-table-scroll",
	);
	if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 1) return;
	// Of a line that was rewritten what it says now, which comes after it.
	let line: Element | null = within;
	while (line?.matches(".fo-versions-line.is-removed"))
		line = line.nextElementSibling;
	const from = line?.matches(".fo-versions-line.is-added") ? line : within;
	const first = from.matches("td, th")
		? from
		: from.querySelector(".fo-versions-ins, .fo-versions-del");
	if (!first) return;
	const box = scroller.getBoundingClientRect();
	const { left, right } = first.getBoundingClientRect();
	if (left >= box.left && right <= box.right - 8) return;
	scroller.scrollLeft += Math.min(right - box.right + 24, left - box.left - 24);
}
