import { useLayoutEffect } from "react";
import type { FolioOptions } from "../options";
import type { Runtime } from "./context";

/** Only the browsers of iPhones and iPads know this one, and only they zoom in on a field. */
const zoomsIn = () =>
	typeof CSS !== "undefined" && CSS.supports("-webkit-touch-callout", "none");

/** How many editors need it, and what the page said before the first one. */
let held = 0;
let before: { meta: HTMLMetaElement; content: string } | null = null;

/**
 * `maximum-scale=1` in the page's viewport, for as long as an editor is there.
 * Safari does not zoom in by itself then; two fingers still can, it only takes
 * this for its own zooming. In the web view of an app they cannot either.
 */
export function keepScale(): () => void {
	const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
	if (!meta || !zoomsIn()) return () => {};
	if (!held++ && !/maximum-scale/.test(meta.content)) {
		before = { meta, content: meta.content };
		meta.content = `${meta.content}, maximum-scale=1`;
	}
	return () => {
		if (--held || !before) return;
		before.meta.content = before.content;
		before = null;
	};
}

/**
 * Keep taps from zooming the page (see the `touchZoom` option). The styles
 * under `[data-zoom]` do most of it: `touch-action` against double taps and
 * pinches, 16px fields against iOS zooming in on focus. WebKit also has its
 * own gesture events and treats some quick taps as double taps regardless.
 * Code is smaller than 16px, so on iOS the page itself is told not to zoom in.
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
		const letGo = touch ? keepScale() : () => {};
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
			letGo();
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
