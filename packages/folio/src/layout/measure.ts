/**
 * Lays blocks out where nobody sees them, as wide as the text is, and measures
 * them: also what is only proposed, not on the page in a long document, or shown
 * in another mode, and as a phone would show it. In the look of the preview,
 * whose lines break where those of the editor do.
 */
import { serializeHtml } from "../markdown";
import { floats, getSchema } from "../model/schema";
import type { Block } from "../model/types";
import { type Box, PageLayout, type PlacedBlock, type PlacedCell } from "./map";
import { LayoutWords } from "./words";

export interface MeasureOptions {
	/** Default: what is in the document. */
	blocks?: readonly Block[];
	/** Only these and those around them. Default: all. */
	around?: readonly string[];
	/** Of the text, in pixels. Default: as it is on the page. */
	width?: number;
}

/** So many blocks before and after those that are asked for. */
const BESIDE = 6;
const MOST = 200;
const PICTURES_MS = 2000;
/** Of the text in the usual layout, where there is no page to look at. */
const WIDTH = 736;
/** As in style.css: where the text is no wider, its letters are smaller. */
const NARROW = 680;

/** Those that are needed, in the order of the document. */
export function chosen(
	blocks: readonly Block[],
	around: readonly string[] | undefined,
): readonly Block[] {
	if (!around) return blocks.slice(0, MOST);
	const wanted = new Set<number>();
	blocks.forEach(({ id }, at) => {
		if (!around.includes(id)) return;
		for (let i = at - BESIDE; i <= at + BESIDE; i++)
			if (i >= 0 && i < blocks.length) wanted.add(i);
	});
	return blocks.filter((_, i) => wanted.has(i));
}

const sizes = new Map<string, Promise<number>>();
/** Width divided by height, and the width in pixels, of a picture; 0: not known. */
function ratioOf(src: string): Promise<number> {
	let found = sizes.get(src);
	if (!found) {
		found = new Promise((resolve) => {
			const image = new Image();
			image.onload = () =>
				resolve(image.naturalWidth / image.naturalHeight || 0);
			image.onerror = () => resolve(0);
			image.src = src;
		});
		sizes.set(src, found);
		if (sizes.size > 200) sizes.delete(sizes.keys().next().value as string);
	}
	return found;
}

/** Pictures that are not there yet have no height: it is said beforehand. */
async function withSizes(article: HTMLElement) {
	const late = new Promise<number>((resolve) =>
		setTimeout(resolve, PICTURES_MS, 0),
	);
	await Promise.all(
		[...article.querySelectorAll("img")].map(async (image) => {
			if (image.style.aspectRatio) return;
			const src = image.getAttribute("src");
			const ratio = src ? await Promise.race([ratioOf(src), late]) : 0;
			if (ratio) image.style.aspectRatio = String(ratio);
			// As the text is wide at most; smaller ones are rare in a document.
			if (ratio && !image.style.width && !image.getAttribute("width"))
				image.style.width = "100%";
		}),
	);
}

/** Of what cells, items and paragraphs are in: between two of them words end. */
const PIECE =
	"td, th, li, p, div, figcaption, blockquote, pre, h1, h2, h3, h4, h5, h6";
const SOLID = "img, video, canvas, iframe, table, hr, svg";
/** So thick is a line of a table, for what is put into one of its cells. */
const EDGE = 0.3;

/** Without the shadow of it: layers that one hardly sees. */
function shapeOf(element: Element): DOMRect {
	const all = [...element.querySelectorAll("path, rect")];
	const faint = all.filter(
		(it) => Number(it.getAttribute("opacity") ?? 1) < 0.1,
	);
	if (!faint.length) return element.getBoundingClientRect();
	const rects = all
		.filter((it) => !faint.includes(it))
		.map((it) => it.getBoundingClientRect());
	const left = Math.min(...rects.map((rect) => rect.left));
	const top = Math.min(...rects.map((rect) => rect.top));
	return new DOMRect(
		left,
		top,
		Math.max(...rects.map((rect) => rect.right)) - left,
		Math.max(...rects.map((rect) => rect.bottom)) - top,
	);
}

/** The cells of a table by row and column; a merged one takes several. */
function cellsIn(nodes: readonly Element[]) {
	const table = nodes
		.map((node) => (node.matches("table") ? node : node.querySelector("table")))
		.find((it) => it !== null);
	const held = new Set<string>();
	return [...(table?.querySelectorAll("tr") ?? [])].flatMap((tr, row) => {
		let col = 0;
		return [...tr.children].flatMap((element) => {
			if (!element.matches("td, th")) return [];
			const { rowSpan: rows = 1, colSpan: cols = 1 } =
				element as HTMLTableCellElement;
			while (held.has(`${row} ${col}`)) col++;
			for (let r = row; r < row + rows; r++)
				for (let c = col; c < col + cols; c++) held.add(`${r} ${c}`);
			const at = { element, row, col, rows, cols };
			col += cols;
			return [at];
		});
	});
}

function measured(
	block: Block,
	nodes: readonly Element[],
	texts: readonly Node[],
	{ box, line, end }: { box: Box; line: number; end: number },
	boxOf: (rect: DOMRect) => Box,
): PlacedBlock {
	let text = "";
	const letters: (Box | null)[] = [];
	let piece: Element | null | undefined;
	/** From where to where in the text a cell has its words. */
	const spans = new Map<Element, [number, number]>();
	const range = document.createRange();
	for (const node of texts) {
		const parent = node.parentElement;
		// What is in a drawing is a picture; a formula is there twice, once unseen.
		if (!parent || parent.closest("svg, .katex-mathml, style, script"))
			continue;
		const own = parent.closest(PIECE);
		if (piece !== undefined && own !== piece && text) {
			text += "\n";
			letters.push(null);
		}
		piece = own;
		const words = node.textContent ?? "";
		for (let i = 0; i < words.length; ) {
			const length = (words.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
			let at: Box | null = null;
			if (words[i].trim()) {
				range.setStart(node, i);
				range.setEnd(node, i + length);
				const rect = range.getBoundingClientRect();
				if (rect.width > 0 && rect.height > 2) at = boxOf(rect);
			}
			for (let each = 0; each < length; each++) letters.push(at);
			text += words.slice(i, i + length);
			i += length;
		}
		const cell = parent.closest("td, th");
		if (cell && words.trim())
			spans.set(cell, [
				spans.get(cell)?.[0] ?? text.length - words.length,
				text.length,
			]);
	}
	const inside = (selector: string) =>
		nodes.flatMap((node) => [
			...(node.matches(selector) ? [node] : []),
			...node.querySelectorAll(selector),
		]);
	const isFloating = floats(block);
	const parts = isFloating
		? inside("[data-id]").map((element) => {
				const { id = "", open } = (element as HTMLElement | SVGElement).dataset;
				const box = boxOf(shapeOf(element));
				return { id, box, ...(open !== undefined && { open }) };
			})
		: [];
	const solids = inside(SOLID)
		.filter((element) => !element.parentElement?.closest("svg, table"))
		// A sheet for drawing is not what is drawn on it.
		.filter(() => !parts.length)
		.map((element) => boxOf(element.getBoundingClientRect()))
		.filter(({ w, h }) => w > 0 && h > 0);
	const inner = inside("td, th").flatMap((cell) => {
		const { x, y, w, h } = boxOf(cell.getBoundingClientRect());
		return [y, y + h]
			.map((at) => ({ x, y: at - EDGE / 2, w, h: EDGE }))
			.concat([x, x + w].map((at) => ({ x: at - EDGE / 2, y, w: EDGE, h })));
	});
	const cells = cellsIn(nodes).map(({ element, ...at }): PlacedCell => {
		const [from, to] = spans.get(element) ?? [0, 0];
		return { ...at, box: boxOf(element.getBoundingClientRect()), from, to };
	});
	if (
		!isFloating &&
		!block.content &&
		!solids.length &&
		!letters.some(Boolean) &&
		box.h
	)
		solids.push(box);
	return {
		id: block.id,
		type: block.type,
		floats: isFloating,
		box,
		line,
		end,
		text,
		letters,
		solids,
		...(inner.length && { inner }),
		...(cells.length && { cells }),
		parts,
	};
}

export async function measure(
	{
		root,
		locale,
		forHtml,
	}: {
		root: HTMLElement;
		locale: string;
		forHtml(blocks: Block[]): Block[];
	},
	all: readonly Block[],
	{ around, width: asked }: MeasureOptions,
): Promise<PageLayout> {
	const blocks = [...chosen(all, around)];
	const article = document.createElement("article");
	article.className = "fo-preview";
	// The words of the editor are 2px in from the edges: else some lines would
	// break one letter later than there.
	article.style.cssText =
		"position:relative;box-sizing:border-box;margin:0;padding:0 2px;max-width:none";
	const html = (some: Block[]) =>
		serializeHtml(forHtml(some), { locale, marked: true });
	// The text by itself: in the HTML what lies over it ends a list and the like,
	// and all below would move a little once something is drawn there.
	const text = blocks.filter((block) => !floats(block));
	article.innerHTML = html(text);
	const above = new Map(
		blocks.filter(floats).map((block) => {
			const sheet = document.createElement("div");
			sheet.style.cssText = "position:absolute;left:2px;right:2px;height:0";
			sheet.innerHTML = html([block]);
			return [block, sheet];
		}),
	);
	await Promise.all([article, ...above.values()].map(withSizes));

	// From here on nothing waits: it is gone again before anything is painted.
	const page = root.querySelector<HTMLElement>(".fo-page");
	const style = page && getComputedStyle(page);
	const own = page
		? page.clientWidth -
			Number.parseFloat(style?.paddingLeft ?? "0") -
			Number.parseFloat(style?.paddingRight ?? "0")
		: 0;
	const width = asked ?? (own > 0 ? own : WIDTH);
	const holder = document.createElement("div");
	holder.setAttribute("aria-hidden", "true");
	holder.style.cssText =
		"position:absolute;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
	const outer = document.createElement("div");
	outer.className = "fo-page";
	outer.style.cssText = `width:${width}px;max-width:none;padding:0;margin:0`;
	outer.append(article);
	holder.append(outer);
	// There the size of the text is said, which is smaller on a narrow screen.
	(root.querySelector(".fo-workspace") ?? root).append(holder);
	if (asked !== undefined && asked <= NARROW) outer.style.fontSize = "15px";
	try {
		// What a script draws is not there: as high as it is on the page.
		const rows = new Map(
			[...root.querySelectorAll<HTMLElement>(".fo-blocks .fo-blk")].map(
				(row) => [row.dataset.blockId, row],
			),
		);
		const byId = new Map(blocks.map((block) => [block.id, block]));
		const found: { block: Block; nodes: Element[]; texts: Node[] }[] = [];
		const walker = document.createTreeWalker(article, NodeFilter.SHOW_COMMENT);
		const marks: Comment[] = [];
		while (walker.nextNode()) marks.push(walker.currentNode as Comment);
		const isMark = (node: Node) => marks.includes(node as Comment);
		for (const mark of marks) {
			const block = byId.get(decodeURIComponent(mark.data));
			if (!block) continue;
			const item = mark.parentElement !== article && mark.parentElement;
			const nodes: Element[] = [];
			const texts: Node[] = [];
			for (
				let node = mark.nextSibling;
				node && !isMark(node);
				node = node.nextSibling
			) {
				const isElement = node instanceof Element;
				// The items beneath it are blocks of their own.
				if (item && (node as Element).matches?.("ul, ol")) break;
				// The list that the next block is in.
				if (isElement && marks.some((other) => node?.contains(other))) break;
				if (isElement) nodes.push(node as Element);
				const inner = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
				// Line breaks between the blocks of the HTML are nobody's words.
				if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
					texts.push(node);
				while (inner.nextNode()) texts.push(inner.currentNode);
			}
			const [first] = nodes;
			if (
				asked === undefined &&
				!block.content &&
				!floats(block) &&
				first instanceof HTMLElement
			) {
				const live = rows.get(block.id)?.offsetHeight ?? 0;
				if (live > first.offsetHeight) first.style.minHeight = `${live}px`;
			}
			found.push({ block, nodes: item ? [item, ...nodes] : nodes, texts });
		}
		const frame = article.getBoundingClientRect();
		const unit = frame.width / 100 || 1;
		const size = Number.parseFloat(getComputedStyle(article).fontSize) || 16;
		const boxOf = (rect: DOMRect): Box => ({
			x: (rect.left - frame.left) / unit,
			y: (rect.top - frame.top) / unit,
			w: rect.width / unit,
			h: rect.height / unit,
		});
		/** Collapsing margins decide it: let the browser do that. */
		const lineAt = (element: Element, after: boolean) => {
			const probe = document.createElement("div");
			element.parentElement?.insertBefore(
				probe,
				after ? element.nextSibling : element,
			);
			const { top } = probe.getBoundingClientRect();
			probe.remove();
			return (top - frame.top) / unit;
		};
		const placed = new Map(
			found.map(({ block, nodes, texts }) => {
				const [node] = nodes;
				const last = nodes[nodes.length - 1];
				// Of an item without those beneath it.
				const rects = node?.matches("li")
					? texts.length
						? [rangeOf(texts).getBoundingClientRect()]
						: [node.getBoundingClientRect()]
					: nodes.map((each) => each.getBoundingClientRect());
				const top = Math.min(...rects.map((rect) => rect.top));
				const bottom = Math.max(...rects.map((rect) => rect.bottom));
				const box = rects.length
					? boxOf(new DOMRect(rects[0].left, top, rects[0].width, bottom - top))
					: { x: 0, y: 0, w: 0, h: 0 };
				const isItem = node?.matches("li");
				// The first has a look of its own, which it would lose with one before it.
				const line =
					!node || isItem || node === article.firstElementChild
						? box.y
						: lineAt(node, false);
				const end = !last || isItem ? box.y + box.h : lineAt(last, true);
				const own = isItem ? nodes.slice(1) : nodes;
				const at = { box, line, end };
				return [block.id, measured(block, own, texts, at, boxOf)];
			}),
		);
		/** Where a block that floats has its line: as `keptAt` says it. */
		const lineOf = (block: Block) => {
			const i = blocks.indexOf(block);
			const before = blocks.slice(0, i).filter((each) => !floats(each));
			const next = blocks.slice(i).find((each) => !floats(each));
			const last = placed.get(before[before.length - 1]?.id ?? "");
			if (before.length === 1 || !next) return last?.end ?? 0;
			return placed.get(next.id)?.line ?? last?.end ?? 0;
		};
		const alone = new PageLayout(
			text.flatMap(({ id }) => placed.get(id) ?? []),
			width,
			size,
		);
		for (const [block, sheet] of above) {
			const line = lineOf(block);
			sheet.style.top = `${line * unit}px`;
			article.append(sheet);
			const element = sheet.querySelector<HTMLElement>(".floats");
			if (element)
				getSchema(block.type)?.follow?.(
					element,
					block,
					new LayoutWords(
						alone,
						blocks.slice(0, blocks.indexOf(block)).filter((it) => !floats(it))
							.length,
						line,
					),
				);
			const box = { x: 0, y: line, w: 100, h: 0 };
			const at = { box, line, end: line };
			placed.set(block.id, measured(block, [...sheet.children], [], at, boxOf));
		}
		return new PageLayout(
			blocks.flatMap(({ id }) => placed.get(id) ?? []),
			width,
			size,
		);
	} finally {
		holder.remove();
	}
}

function rangeOf(texts: readonly Node[]): Range {
	const range = document.createRange();
	range.setStartBefore(texts[0]);
	range.setEndAfter(texts[texts.length - 1]);
	return range;
}
