import { useLayoutEffect } from "react";
import type { FolioOptions } from "../options";
import type { Runtime } from "./context";

/**
 * Keep taps from zooming the page (see the `touchZoom` option). The styles
 * under `[data-zoom]` do most of it: `touch-action` against double taps and
 * pinches, 16px fields against iOS zooming in on focus. WebKit also has its
 * own gesture events and treats some quick taps as double taps regardless.
 */
export function useTouchZoom(
	option: FolioOptions["touchZoom"],
	{ root, layer }: Pick<Runtime, "root" | "layer">,
) {
	const zoom = option === true ? null : option === false ? "none" : "pinch";
	useLayoutEffect(() => {
		const parts = [root.current, layer].filter((el) => el !== null);
		if (!zoom) return;
		const stop = (e: Event) => {
			if (e.cancelable) e.preventDefault();
		};
		const stopPinch = (e: TouchEvent) => {
			if (e.touches.length > 1) stop(e);
		};
		const touch = window.matchMedia("(pointer: coarse)").matches;
		for (const el of parts) {
			el.dataset.zoom = zoom;
			if (!touch) continue;
			el.addEventListener("dblclick", stop);
			if (zoom === "pinch") continue;
			el.addEventListener("gesturestart", stop);
			el.addEventListener("gesturechange", stop);
			el.addEventListener("touchmove", stopPinch, { passive: false });
		}
		return () => {
			for (const el of parts) {
				delete el.dataset.zoom;
				el.removeEventListener("dblclick", stop);
				el.removeEventListener("gesturestart", stop);
				el.removeEventListener("gesturechange", stop);
				el.removeEventListener("touchmove", stopPinch);
			}
		};
	}, [zoom, root, layer]);
}
