import type { Point } from "../../cover";
import { ZOOMED } from "../virtual/blockGeometry";

const MAX = 8;
/**
 * What is behind the text is on the scroller, which is not drawn larger. These
 * say where that is, for the page to have it instead: from its own corner.
 */
const GROUND = ["--fo-ground-x", "--fo-ground-y", "--fo-ground-width"];

/**
 * Makes the page larger under a cover. The text is only drawn larger: its lines
 * break where they did. The cover itself is not: it is as large as the text
 * then looks, so that what a plugin has on it keeps its size.
 */
export class Magnifier {
	zoom = 1;
	/** Parts of a pixel that could not be scrolled by yet. */
	private rest = { x: 0, y: 0 };
	/** The page is at least as high as the editor; larger, it would grow by that. */
	private least = 0;
	private readonly observer = new ResizeObserver(() => this.layout());

	constructor(
		private readonly surface: HTMLElement,
		private readonly page: HTMLElement,
		private readonly scroller: HTMLElement,
	) {
		this.observer.observe(page);
		this.observer.observe(scroller);
	}

	/** What is below `at`, a place in the viewport, stays there. */
	magnify(zoom: number, at = this.middle()) {
		const next = Math.min(MAX, Math.max(1, zoom || 1));
		if (next === this.zoom) return;
		if (this.zoom === 1)
			this.least = Math.min(this.page.offsetHeight, this.scroller.clientHeight);
		const before = this.surface.getBoundingClientRect();
		const x = (at.x - before.left) / this.zoom;
		const y = (at.y - before.top) / this.zoom;
		this.zoom = next;
		this.layout();
		const after = this.surface.getBoundingClientRect();
		this.scrollBy(after.left + x * next - at.x, after.top + y * next - at.y);
	}

	/** Whether that moved anything. */
	scrollBy(x: number, y: number): boolean {
		const { scroller } = this;
		// In an editor as high as its text the page around it is what scrolls.
		const port =
			scroller.scrollHeight > scroller.clientHeight + 1
				? scroller
				: (document.scrollingElement ?? scroller);
		const by = { x: x + this.rest.x, y: y + this.rest.y };
		const left = Math.trunc(by.x);
		const top = Math.trunc(by.y);
		this.rest = { x: by.x - left, y: by.y - top };
		if (!left && !top) return true;
		const before = [scroller.scrollLeft, port.scrollTop];
		if (left) scroller.scrollLeft += left;
		if (top) port.scrollTop += top;
		return scroller.scrollLeft !== before[0] || port.scrollTop !== before[1];
	}

	/** As it was, with the same part of the text in the middle. */
	drop() {
		this.observer.disconnect();
		this.magnify(1);
	}

	private middle(): Point {
		const box = this.scroller.getBoundingClientRect();
		const top = Math.max(0, box.top);
		const bottom = Math.min(window.innerHeight, box.bottom);
		return { x: (box.left + box.right) / 2, y: (top + bottom) / 2 };
	}

	private layout() {
		const { zoom, surface, page, scroller } = this;
		if (zoom === 1) {
			if (!(ZOOMED in scroller.dataset)) return;
			delete scroller.dataset[ZOOMED];
			for (const name of ["transform", "transformOrigin", "minHeight"] as const)
				page.style[name] = "";
			for (const name of GROUND) page.style.removeProperty(name);
			surface.style.width = surface.style.height = "";
			return;
		}
		scroller.dataset[ZOOMED] = String(zoom);
		const { paddingLeft, paddingRight } = getComputedStyle(scroller);
		const width =
			scroller.clientWidth -
			Number.parseFloat(paddingLeft) -
			Number.parseFloat(paddingRight);
		page.style.minHeight = `${this.least}px`;
		// From the corner of the cover, also where the text is in the middle.
		page.style.transformOrigin = `${surface.offsetLeft - page.offsetLeft}px 0`;
		page.style.transform = `scale(${zoom})`;
		// Both are laid out in the same parent.
		const from = [scroller, page].map((el) => [el.offsetLeft, el.offsetTop]);
		const inside = page.offsetParent === scroller;
		const [x, y] = [0, 1].map((i) => (inside ? 0 : from[0][i]) - from[1][i]);
		const ground = [x, y, scroller.clientWidth];
		GROUND.forEach((name, i) => {
			page.style.setProperty(name, `${ground[i]}px`);
		});
		surface.style.width = `${width * zoom}px`;
		surface.style.height = `${page.offsetHeight * zoom}px`;
	}
}
