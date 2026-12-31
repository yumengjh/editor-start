import type { KeyboardEvent } from "react";
import { navigationKey } from "../navigation/keys";

export function focusMenuEdge(root: HTMLElement, edge: "first" | "last") {
	const items = root.querySelectorAll<HTMLButtonElement>(
		'[role^="menuitem"]:enabled',
	);
	items[edge === "first" ? 0 : items.length - 1]?.focus();
}

/** Popover handles Up, Down and Escape in the capture phase. */
export function menuKeys(
	event: KeyboardEvent<HTMLElement>,
	opener: HTMLElement | undefined,
	close: () => void,
) {
	const key = navigationKey(event);
	if (key === "Tab") {
		// Let the browser continue the tab sequence from the original trigger.
		if (opener?.isConnected) opener.focus({ preventScroll: true });
		close();
		return;
	}
	if (key !== "Home" && key !== "End") return key;
	event.preventDefault();
	focusMenuEdge(event.currentTarget, key === "Home" ? "first" : "last");
}
