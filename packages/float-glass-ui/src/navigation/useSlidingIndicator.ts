import { useEffect, useLayoutEffect, useState } from "react";

const useBeforePaint =
	typeof window === "undefined" ? useEffect : useLayoutEffect;
const properties = [
	"--fgui-indicator-x",
	"--fgui-indicator-y",
	"--fgui-indicator-width",
	"--fgui-indicator-height",
] as const;

/**
 * Attach the ref and the fgui-sliding class to the same positioned container.
 * The selector identifies its selected child, e.g. '[aria-selected="true"]'.
 * The indicator follows the child's untransformed box in scroll-content space.
 */
export function useSlidingIndicator<T extends HTMLElement = HTMLDivElement>(
	activeSelector: string,
): (node: T | null) => void {
	const [container, attach] = useState<T | null>(null);

	useBeforePaint(() => {
		if (!container) return;
		function measure() {
			if (!container) return;
			const selected = container.querySelector<HTMLElement>(activeSelector);
			if (!selected || !selected.offsetWidth || !selected.offsetHeight) {
				container.removeAttribute("data-fgui-indicator");
				return;
			}
			// Physical offsets use the same origin as the absolutely positioned
			// indicator, including when the RTL scroll origin is on the right.
			const box = [
				selected.offsetLeft,
				selected.offsetTop,
				selected.offsetWidth,
				selected.offsetHeight,
			];
			for (const [index, property] of properties.entries()) {
				const next = `${box[index]}px`;
				if (container.style.getPropertyValue(property) !== next)
					container.style.setProperty(property, next);
			}
			container.toggleAttribute("data-fgui-indicator", true);
		}
		const resize =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(measure);
		function observeSizes() {
			if (!container || !resize) return;
			resize.disconnect();
			resize.observe(container);
			for (const child of container.children) resize.observe(child);
		}
		observeSizes();
		const mutations = new MutationObserver((records) => {
			if (records.some((record) => record.type === "childList")) observeSizes();
			measure();
		});
		mutations.observe(container, {
			childList: true,
			attributes: true,
			subtree: true,
		});
		// An inherited direction change can reorder the children without resizing them.
		for (
			let ancestor = container.parentElement;
			ancestor;
			ancestor = ancestor.parentElement
		) {
			mutations.observe(ancestor, {
				attributes: true,
				attributeFilter: ["dir"],
			});
		}
		window.addEventListener("resize", measure);
		measure();
		return () => {
			resize?.disconnect();
			mutations.disconnect();
			window.removeEventListener("resize", measure);
			container.removeAttribute("data-fgui-indicator");
			for (const property of properties)
				container.style.removeProperty(property);
		};
	}, [container, activeSelector]);

	return attach;
}
