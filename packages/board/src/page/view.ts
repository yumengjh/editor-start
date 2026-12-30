import { boundsOfAll } from "../core/geometry";
import {
	type Ink,
	itemSvg,
	type Layer,
	layersOf,
	readInk,
	sheetAttributes,
} from "./data";
import type { InkBlockContext } from "./editor";

const SVG = "http://www.w3.org/2000/svg";

/** Everything in a block; what stays the same keeps its element. */
class Drawing {
	private readonly sheets: SVGSVGElement[] = [];
	private drawn = new Map<string, { svg: string; node: SVGGElement }>();

	constructor(private readonly host: HTMLElement) {}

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
			const before = this.sheets[i - 1];
			this.host.insertBefore(
				sheet,
				before ? before.nextSibling : this.host.firstChild,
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

/** What the block draws in the text: nothing of it answers a press. */
export function drawInk(el: HTMLElement, first: InkBlockContext) {
	/** What one sees of it, for the frames of a review or a note. */
	const box = document.createElement("span");
	box.className = "yb-page-box";
	box.dataset.floatBox = "";
	el.classList.add("yb-page-ink");
	el.append(box);
	const drawing = new Drawing(el);
	const show = (ctx: InkBlockContext) => {
		const ink = readInk(ctx.block.props);
		drawing.show(ink);
		const bounds = boundsOfAll(ink.elements, ink.lookup);
		const share = (value: number) => String(value / ink.width);
		box.hidden = !bounds;
		if (!bounds) return;
		box.style.setProperty("--w", `${ink.width / 16}em`);
		box.style.setProperty("--x", share(bounds.x));
		box.style.setProperty("--y", share(bounds.y));
		box.style.setProperty("--ww", share(bounds.w));
		box.style.setProperty("--hh", share(bounds.h));
	};
	show(first);
	return { update: show };
}
