import type { Place } from "../../annotate";
import type { EditorStore } from "../../store/store";
import { supportsHighlight } from "../selection/paint";
import type { OwnedAnnotation } from "./host";
import { type Drawn, drawnAt } from "./places";

/** Each on top of those before it. */
const LOOKS = ["hint", "mark", "deep", "current"] as const;
type Look = (typeof LOOKS)[number];
const nameOf = (look: Look) => `fo-annotation-${look}`;

type View = Window & typeof globalThis;
type TextPlace = Extract<Place, { kind: "text" }>;

/** Where two of them say something about the same words. */
function shared(places: readonly TextPlace[]): TextPlace[] {
	const out: TextPlace[] = [];
	places.forEach((a, i) => {
		for (const b of places.slice(i + 1)) {
			if (a.block !== b.block) continue;
			const from = Math.max(a.from, b.from);
			const to = Math.min(a.to, b.to);
			if (to > from) out.push({ kind: "text", block: a.block, from, to });
		}
	});
	return out;
}

/**
 * Draws the words of annotations without touching them, as the selection
 * across blocks is drawn; older browsers get rectangles behind the text.
 */
export class AnnotationPainter {
	private ranges: [Look, Range][] = [];
	private frames: Element[] = [];
	private readonly natively: boolean;

	constructor(
		private readonly store: EditorStore,
		private readonly root: HTMLElement,
		private readonly overlay: HTMLElement,
	) {
		this.natively = supportsHighlight(
			overlay.ownerDocument.defaultView as View | null,
		);
	}

	clear() {
		if (this.natively)
			for (const [look, range] of this.ranges) {
				const highlight = CSS.highlights.get(nameOf(look));
				highlight?.delete(range);
				if (!highlight?.size) CSS.highlights.delete(nameOf(look));
			}
		this.ranges = [];
		this.frames = [];
	}

	paint(all: readonly OwnedAnnotation[]) {
		this.clear();
		const add = (look: Look, drawn: Drawn | null) => {
			for (const range of drawn?.ranges ?? []) this.ranges.push([look, range]);
			this.frames.push(...(drawn?.frames ?? []));
		};
		const texts: TextPlace[] = [];
		for (const { annotation } of all) {
			const { look = "mark", current, places } = annotation;
			if (look === "none") continue;
			for (const place of places) {
				add(current ? "current" : look, drawnAt(this.store, this.root, place));
				if (place.kind === "text") texts.push(place);
			}
		}
		for (const place of shared(texts))
			add("deep", drawnAt(this.store, this.root, place));
		if (this.natively)
			for (const [look, range] of this.ranges) {
				let highlight = CSS.highlights.get(nameOf(look));
				if (!highlight) {
					highlight = new Highlight();
					highlight.priority = LOOKS.indexOf(look) + 1;
					CSS.highlights.set(nameOf(look), highlight);
				}
				highlight.add(range);
			}
		this.place();
	}

	/** What is drawn as boxes has to be where the text went. */
	place() {
		const origin = this.overlay.getBoundingClientRect();
		const boxes: HTMLElement[] = [];
		const box = (look: string, rect: DOMRect) => {
			if (!rect.width || !rect.height) return;
			const div = document.createElement("div");
			div.dataset.look = look;
			div.style.cssText = `left:${rect.left - origin.left}px;top:${rect.top - origin.top}px;width:${rect.width}px;height:${rect.height}px`;
			boxes.push(div);
		};
		if (!this.natively)
			for (const [look, range] of this.ranges)
				for (const rect of range.getClientRects()) box(look, rect);
		for (const frame of this.frames)
			if (frame.isConnected) box("frame", frame.getBoundingClientRect());
		if (boxes.length || this.overlay.childElementCount)
			this.overlay.replaceChildren(...boxes);
	}
}
