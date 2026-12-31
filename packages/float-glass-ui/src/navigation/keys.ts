import type { KeyboardEvent } from "react";

/** Leave browser shortcuts, editor commands and IME composition alone. */
export function navigationKey(event: KeyboardEvent<HTMLElement>) {
	if (
		event.defaultPrevented ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.nativeEvent.isComposing
	)
		return;
	return event.key;
}

/** Move through a horizontal collection in visual order. */
export function horizontalIndex(
	event: KeyboardEvent<HTMLElement>,
	current: number,
	count: number,
) {
	if (current < 0 || !count) return;
	const key = navigationKey(event);
	if (
		key !== "Home" &&
		key !== "End" &&
		key !== "ArrowLeft" &&
		key !== "ArrowRight"
	)
		return;
	event.preventDefault();
	if (key === "Home") return 0;
	if (key === "End") return count - 1;
	const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
	const delta = (key === "ArrowRight") !== rtl ? 1 : -1;
	return (current + delta + count) % count;
}
