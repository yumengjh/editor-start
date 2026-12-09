import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { blockIdAtNode } from "./blockGeometry";

/** Native focus and selection also cover embedded controls that do not set activeId. */
export function useBlockPins(
	root: RefObject<HTMLDivElement | null>,
	enabled: boolean,
) {
	const [focused, setFocused] = useState<string | null>(null);
	const composing = useRef<string | null>(null);
	const [composingId, setComposingId] = useState<string | null>(null);
	const [endpoints, setEndpoints] = useState<
		readonly [string | null, string | null]
	>([null, null]);

	useLayoutEffect(() => {
		const element = root.current;
		if (!enabled || !element) return;
		const doc = element.ownerDocument;
		const onFocus = (e: FocusEvent) => {
			const node = e.type === "focusin" ? e.target : e.relatedTarget;
			setFocused(blockIdAtNode(element, node instanceof Node ? node : null));
		};
		const onComposition = (e: CompositionEvent) => {
			const id = blockIdAtNode(
				element,
				e.target instanceof Node ? e.target : null,
			);
			if (e.type === "compositionstart") composing.current = id;
			else if (composing.current === id) composing.current = null;
			setComposingId(composing.current);
		};
		const onSelection = () => {
			const selected = doc.getSelection();
			const anchor =
				selected && !selected.isCollapsed
					? blockIdAtNode(element, selected.anchorNode)
					: null;
			const focus =
				selected && !selected.isCollapsed
					? blockIdAtNode(element, selected.focusNode)
					: null;
			setEndpoints((prev) =>
				prev[0] === anchor && prev[1] === focus ? prev : [anchor, focus],
			);
		};
		setFocused(blockIdAtNode(element, doc.activeElement));
		setComposingId(null);
		onSelection();
		element.addEventListener("focusin", onFocus, true);
		element.addEventListener("focusout", onFocus, true);
		element.addEventListener("compositionstart", onComposition, true);
		element.addEventListener("compositionend", onComposition, true);
		doc.addEventListener("selectionchange", onSelection);
		return () => {
			composing.current = null;
			element.removeEventListener("focusin", onFocus, true);
			element.removeEventListener("focusout", onFocus, true);
			element.removeEventListener("compositionstart", onComposition, true);
			element.removeEventListener("compositionend", onComposition, true);
			doc.removeEventListener("selectionchange", onSelection);
		};
	}, [root, enabled]);

	return { focused, composing, composingId, endpoints };
}
