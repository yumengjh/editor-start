import { boundsOfAll, type Rect } from "../core/geometry";
import { type InkState, inkChanges } from "./compare";
import {
	type Ink,
	itemSvg,
	type Layer,
	layersOf,
	readInk,
	sheetAttributes,
} from "./data";
import type { InkBlockContext, PageWords } from "./editor";
import { layInk, unlaid } from "./lay";

const SVG = "http://www.w3.org/2000/svg";

/** Everything in a block; what stays the same keeps its element. */
class Drawing {
	private readonly sheets: SVGSVGElement[] = [];
	private drawn = new Map<string, { svg: string; node: SVGGElement }>();

	constructor(
		private readonly host: HTMLElement,
		/** The sheets come right after it, or first. */
		private readonly after: Element | null = null,
	) {}

	show(ink: Ink) {
		const layers = layersOf(ink.elements);
		const next: typeof this.drawn = new Map();
		for (const [i, layer] of layers.entries())
			this.fill(this.sheet(i), ink, layer, i === 0, next);
		for (const [id, { node }] of this.drawn) if (!next.has(id)) node.remove();
		this.drawn = next;
		for (const sheet of this.sheets.splice(layers.length)) sheet.remove();
	}

	private sheet(i: number) {
		let sheet = this.sheets[i];
		if (!sheet) {
			sheet = document.createElementNS(SVG, "svg");
			// Fainter where all of it is gone.
			sheet.dataset.floatPicture = "";
			const before = this.sheets[i - 1];
			this.host.insertBefore(
				sheet,
				before || this.after
					? ((before ?? this.after)?.nextSibling ?? null)
					: this.host.firstChild,
			);
			this.sheets[i] = sheet;
		}
		return sheet;
	}

	private fill(
		sheet: SVGSVGElement,
		ink: Ink,
		layer: Layer,
		first: boolean,
		next: typeof this.drawn,
	) {
		const attributes = sheetAttributes(ink.width, layer, first);
		for (const name of ["role", "aria-label", "aria-hidden"])
			if (!(name in attributes)) sheet.removeAttribute(name);
		for (const [name, value] of Object.entries(attributes))
			sheet.setAttribute(name, value);
		let after: Element | null = null;
		for (const el of layer.elements) {
			const svg = itemSvg(el, ink.lookup);
			let item = this.drawn.get(el.id);
			if (item?.svg !== svg) {
				const node = document.createElementNS(SVG, "g");
				node.innerHTML = svg;
				node.dataset.ink = el.id;
				item?.node.remove();
				item = { svg, node };
			}
			next.set(el.id, item);
			// Only what is new or was moved is put in its place.
			const at: Element | null = after
				? after.nextElementSibling
				: sheet.firstElementChild;
			if (at !== item.node) sheet.insertBefore(item.node, at);
			after = item.node;
		}
	}
}

/** A frame of the editor's goes around it. */
function frame(state?: InkState) {
	const box = document.createElement("span");
	box.className = "yb-page-box";
	box.dataset.floatBox = "";
	if (state) box.dataset.floatState = state;
	return box;
}

function place(box: HTMLElement, { x, y, w, h }: Rect, width: number) {
	// A level line has no height, and one has to be divided by it.
	const share = (value: number, least = Number.NEGATIVE_INFINITY) =>
		String(Math.max(value, least) / width);
	box.style.setProperty("--w", `${width / 16}em`);
	box.style.setProperty("--x", share(x));
	box.style.setProperty("--y", share(y));
	box.style.setProperty("--ww", share(w, 1));
	box.style.setProperty("--hh", share(h, 1));
}

const wordsAre = (ink: Ink, words: PageWords | null) =>
	words && ink.elements.length ? layInk(ink, words) : unlaid(ink);

/** What the block draws in the text: nothing of it answers a press. */
export function drawInk(el: HTMLElement, first: InkBlockContext) {
	/** What one sees of it, for the frames of a review or a note. */
	const box = frame();
	el.classList.add("yb-page-ink");
	el.append(box);
	const drawing = new Drawing(el);
	let { props } = first.block;
	const show = (words: PageWords | null) => {
		const ink = wordsAre(readInk(props), words);
		drawing.show(ink);
		const bounds = boundsOfAll(ink.elements, ink.lookup);
		box.hidden = !bounds;
		if (bounds) place(box, bounds, ink.width);
	};
	show(null);
	return {
		update(ctx: InkBlockContext) {
			props = ctx.block.props;
			show(null);
		},
		follow: show,
	};
}

/**
 * What changes in a drawing, item by item: what is new, changed and gone each has
 * its frames, and what is gone or was elsewhere is drawn faintly behind the rest.
 * In two columns each shows its own.
 */
export function compareInk(el: HTMLElement, first: InkBlockContext) {
	if (!first.was) return drawInk(el, first);
	const behind = document.createElement("div");
	behind.className = "yb-page-was";
	el.classList.add("yb-page-ink");
	el.append(behind);
	const old = new Drawing(behind);
	const drawing = new Drawing(el, behind);
	let ctx = first;
	const show = (words: PageWords | null) => {
		const { block, was, side } = ctx;
		const now = readInk(block.props);
		const before = readInk(was?.props ?? {});
		const [laidBefore, laidNow] = [before, now].map((ink) =>
			wordsAre(ink, words),
		);
		const { left, frames } = inkChanges(before, now, laidBefore, laidNow);
		drawing.show(side === "before" ? laidBefore : laidNow);
		old.show({ ...laidBefore, elements: side ? [] : left });
		for (const box of el.querySelectorAll(":scope > .yb-page-box"))
			box.remove();
		for (const { state, bounds } of frames) {
			const isOld = state === "removed" || state === "was";
			if (side && isOld !== (side === "before")) continue;
			// Beside the other it is not faint: it is the one that changes.
			const box = frame(side && state === "was" ? "modified" : state);
			place(box, bounds, (isOld ? laidBefore : laidNow).width);
			el.append(box);
		}
	};
	show(null);
	return {
		update(next: InkBlockContext) {
			ctx = next;
			show(null);
		},
		follow: show,
	};
}
