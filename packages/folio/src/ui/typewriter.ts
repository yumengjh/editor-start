import { useEffect } from "react";
import { caretRect } from "../dom/selection";
import { useEditor, useRuntime } from "./context";

/** Where the line that is written stays, from the top of what is in view. */
const LINE_AT = 0.42;

/** Scroll the line with the caret to where it stays. */
export function centerCaret(el?: HTMLElement | null) {
	if (!el) return;
	const scroller = el.closest<HTMLElement>("[data-scroller]");
	const rect = caretRect(el);
	if (!scroller || !rect) return;
	const box = scroller.getBoundingClientRect();
	scroller.scrollTop += rect.top - (box.top + box.height * LINE_AT);
}

/**
 * Keeps that line in its place also when Enter begins another one or the arrow
 * keys go to it. Not after a click: the text would move away under the pointer.
 */
function followCaret(root: HTMLElement): () => void {
	const doc = root.ownerDocument;
	let byKeys = false;
	let frame = 0;
	const onKey = () => {
		byKeys = true;
	};
	const onPointer = () => {
		byKeys = false;
	};
	const onSelection = () => {
		if (!byKeys || frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			const active = doc.activeElement;
			if (
				byKeys &&
				active instanceof HTMLElement &&
				active.matches(".fo-blocks [data-rich]") &&
				root.contains(active) &&
				doc.getSelection()?.isCollapsed
			)
				centerCaret(active);
		});
	};
	// Phone keyboards may send no key for Enter, but always what it does.
	root.addEventListener("keydown", onKey, true);
	root.addEventListener("beforeinput", onKey, true);
	doc.addEventListener("pointerdown", onPointer, true);
	doc.addEventListener("selectionchange", onSelection);
	return () => {
		cancelAnimationFrame(frame);
		root.removeEventListener("keydown", onKey, true);
		root.removeEventListener("beforeinput", onKey, true);
		doc.removeEventListener("pointerdown", onPointer, true);
		doc.removeEventListener("selectionchange", onSelection);
	};
}

/** The setting at work; draws nothing. */
export function Typewriter() {
	const { root } = useRuntime();
	const on = useEditor((s) => s.settings.typewriter);
	useEffect(() => {
		if (on && root.current) return followCaret(root.current);
	}, [on, root]);
	return null;
}
