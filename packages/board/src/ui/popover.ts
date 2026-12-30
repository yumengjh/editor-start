import type { Point, Rect } from "../core/geometry";
import { h } from "./dom";

interface Popover {
	el: HTMLElement;
	anchor: HTMLElement | Point;
	/** Where the anchor was: a bar may replace its buttons meanwhile. */
	target: Rect | null;
	close(): void;
}

export interface PopoverPlace {
	/** What it is placed in, and as large as what may be covered. */
	root: HTMLElement;
	/** What it is put into. */
	layer: HTMLElement;
	/** The focus was in one that closes. */
	focus(): void;
}

/** The one small panel that is open, next to its button or at a point. */
export class Popovers {
	private popover: Popover | null = null;
	private readonly outside = (e: Event) => {
		const { popover } = this;
		if (!popover) return;
		const target = e.target as Node;
		if (popover.el.contains(target)) return;
		// Its own button closes it with the click that follows.
		if (
			popover.anchor instanceof HTMLElement &&
			popover.anchor.contains(target)
		)
			return;
		this.close();
	};

	constructor(private readonly place: PopoverPlace) {
		document.addEventListener("pointerdown", this.outside, true);
	}

	destroy() {
		this.close();
		document.removeEventListener("pointerdown", this.outside, true);
	}

	/** The one that is open belongs to a button in here. */
	from(element: HTMLElement): boolean {
		const anchor = this.popover?.anchor;
		return anchor instanceof HTMLElement && element.contains(anchor);
	}

	/** Opens it; from the same button again, closes it. */
	open(anchor: HTMLElement | Point, content: HTMLElement, label: string) {
		const again = this.popover?.anchor === anchor;
		this.close();
		if (again) return;
		const el = h(
			"div",
			{
				class: "yb-glass yb-popover",
				attrs: { role: "group", "aria-label": label },
			},
			content,
		);
		this.place.layer.append(el);
		const expanded = anchor instanceof HTMLElement ? anchor : null;
		expanded?.setAttribute("aria-expanded", "true");
		this.popover = {
			el,
			anchor,
			target: null,
			close: () => {
				expanded?.removeAttribute("aria-expanded");
				const inside = el.contains(document.activeElement);
				el.inert = true;
				el.dataset.closing = "";
				if (inside) this.place.focus();
				const remove = () => el.remove();
				el.addEventListener("transitionend", remove, { once: true });
				setTimeout(remove, 260);
			},
		};
		el.addEventListener("yb-resize", () => this.settle());
		this.settle();
	}

	private settle() {
		const { popover } = this;
		if (!popover) return;
		const { el, anchor } = popover;
		const root = this.place.root.getBoundingClientRect();
		if (!(anchor instanceof HTMLElement))
			popover.target = { ...anchor, w: 0, h: 0 };
		else if (anchor.isConnected || !popover.target) {
			const r = anchor.getBoundingClientRect();
			popover.target = {
				x: r.left - root.left,
				y: r.top - root.top,
				w: r.width,
				h: r.height,
			};
		}
		const { target } = popover;
		const w = el.offsetWidth;
		const height = el.offsetHeight;
		const gap = target.h ? 12 : 4;
		const up = target.y - gap;
		const down = root.height - target.y - target.h - gap;
		// At a point it opens downwards like a menu, from the bars to the free side.
		const below = target.h ? down >= up : down >= height + 8 || down >= up;
		const y = below ? target.y + target.h + gap : up - height;
		const x = target.h ? target.x + target.w / 2 - w / 2 : target.x;
		const left = Math.max(8, Math.min(x, root.width - w - 8));
		const top = Math.max(8, Math.min(y, root.height - height - 8));
		el.style.left = `${left}px`;
		el.style.top = `${top}px`;
		el.style.transformOrigin = `${target.x + target.w / 2 - left}px ${below ? 0 : height}px`;
	}

	close(): boolean {
		const { popover } = this;
		if (!popover) return false;
		this.popover = null;
		popover.close();
		return true;
	}
}
