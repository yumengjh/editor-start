import type { Picking } from "../../annotate";
import type { Runtime } from "../context";
import { readPlace, readRange } from "./places";

/** How long a selection made with a finger rests before it is taken: its ends can be moved. */
const RESTS_MS = 800;
/** With ⌘/Ctrl these would write, or format. */
const WRITES = "abcdefghijklmnopqrstuvwxyz".replace(/[acfgnprstw]/g, "");

/**
 * Points at things in `list` instead of writing there: nothing is typed, no
 * keyboard comes up, and nothing that is pressed does what it does otherwise.
 * Words can be selected as ever.
 */
export function startPicking(
	{ store, root }: Runtime,
	list: HTMLElement,
	picking: () => Picking | null,
): () => void {
	const off = new AbortController();
	const { signal } = off;
	const on = <K extends keyof HTMLElementEventMap>(
		type: K,
		listener: (event: HTMLElementEventMap[K]) => void,
	) => list.addEventListener(type, listener, { capture: true, signal });
	const own = (event: Event) =>
		event.target instanceof Element &&
		event.target.closest("[data-card], .fo-annotations");
	const cancel = (event: Event) => {
		if (own(event)) return;
		event.preventDefault();
		event.stopPropagation();
	};
	/** With nothing focused there is nothing to type in, nor to compose. */
	const rest = () => {
		store.clearSelection();
		document.getSelection()?.removeAllRanges();
		const { activeElement } = document;
		if (activeElement instanceof HTMLElement && list.contains(activeElement))
			activeElement.blur();
	};

	let touch = false;
	let down: { x: number; y: number } | null = null;
	/** The click that ends a selection points at nothing. */
	let swallow = false;
	let timer = 0;
	const take = () => {
		const range = readRange(store, root.current);
		if (!range) return false;
		picking()?.onSelect(range);
		rest();
		return true;
	};

	list.setAttribute("data-picking", "");
	rest();
	const quiet = () => {
		for (const field of list.querySelectorAll<HTMLElement>(
			"[contenteditable=true]:not([inputmode]), textarea:not([inputmode])",
		))
			if (!field.closest("[data-card]")) {
				field.inputMode = "none";
				field.dataset.quiet = "";
			}
	};
	quiet();
	const observer = new MutationObserver(quiet);
	observer.observe(list, { childList: true, subtree: true });

	on("pointerdown", (event) => {
		touch = event.pointerType === "touch";
		down = { x: event.clientX, y: event.clientY };
		swallow = false;
	});
	on("mousedown", (event) => {
		// A finger that taps would put the caret there; a mouse has to, to select.
		if (touch) cancel(event);
	});
	window.addEventListener(
		"pointerup",
		(event) => {
			if (touch || !down || event.button !== 0) return;
			const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
			down = null;
			if (moved < 4) return;
			swallow = true;
			// The selection is only complete after this.
			setTimeout(() => {
				if (!signal.aborted) take();
			});
		},
		{ signal },
	);
	document.addEventListener(
		"selectionchange",
		() => {
			clearTimeout(timer);
			if (!touch || document.getSelection()?.isCollapsed) return;
			swallow = true;
			timer = window.setTimeout(take, RESTS_MS);
		},
		{ signal },
	);
	on("click", (event) => {
		if (own(event)) return;
		cancel(event);
		const taken = swallow;
		swallow = false;
		if (taken) return;
		const place = readPlace(store, root.current, event.clientX, event.clientY);
		rest();
		if (place) picking()?.onPoint(place);
	});
	for (const type of [
		"beforeinput",
		"paste",
		"cut",
		"drop",
		"dblclick",
	] as const)
		on(type, cancel);
	on("keydown", (event) => {
		if (own(event) || event.key === "Escape") return;
		const mod = event.metaKey || event.ctrlKey;
		if (mod && !WRITES.includes(event.key.toLowerCase())) return;
		cancel(event);
	});
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			picking()?.onLeave();
		},
		{ capture: true, signal },
	);

	return () => {
		off.abort();
		clearTimeout(timer);
		observer.disconnect();
		list.removeAttribute("data-picking");
		for (const field of list.querySelectorAll<HTMLElement>("[data-quiet]")) {
			field.removeAttribute("inputmode");
			delete field.dataset.quiet;
		}
	};
}
