/**
 * Cuts a document into pages: takes what is laid out already, box after box, and
 * looks where each one ends. A paragraph is cut between its lines, a table
 * between its rows, a list anywhere between lines.
 */

/** What one page can hold: a box in the document, not scaled. */
export interface Box {
	body: HTMLElement;
	height: number;
}

/** Marks a page break in the text; "1": the numbers of pages start there. */
export const BREAK = "data-yd-break";

/** Fewer lines than this are not left alone at the end or the top of a page. */
const TOGETHER = 2;
const SLACK = 0.5;

const isHeading = (node: Element) => /^H[1-6]$/.test(node.tagName);
const isAtom = (node: Element) =>
	/^(?:FIGURE|IMG|HR|SVG|CANVAS)$/i.test(node.tagName);
const captionOf = (node: Element) =>
	node.matches("p.caption") ? (node.getAttribute("data-kind") ?? "figure") : "";

/** "**1. Aims**" on a line of its own: many write small headings like that. */
function isLikeHeading(node: Element) {
	const text = node.textContent?.trim() ?? "";
	if (node.tagName !== "P" || !text || text.length > 40) return false;
	const bold = [...node.querySelectorAll("strong")]
		.map(({ textContent }) => textContent)
		.join("");
	return bold.trim() === text;
}

/** A heading and what it is about; a picture and its caption. */
function staysWith(node: Element, next: Element) {
	if (isHeading(node) || isLikeHeading(node)) return true;
	if (captionOf(node)) return captionOf(node) === "table" && isTable(next);
	const below = captionOf(next);
	return (
		Boolean(below) && below !== "table" && (isAtom(node) || node.matches("pre"))
	);
}
const isTable = (node: Element): node is HTMLTableElement =>
	node.tagName === "TABLE";

interface Line {
	top: number;
	bottom: number;
	/** What it begins with: a place in a text, or an element. */
	node: Text | Element;
	/** The paragraph it is a line of. */
	of: Element;
}

const isInline = (node: Element) =>
	getComputedStyle(node).display.startsWith("inline");

function linesOf(root: Element): Line[] {
	const lines: Line[] = [];
	const walker = document.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
	);
	const range = document.createRange();
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const isText = node instanceof Text;
		if (!isText && !isAtom(node as Element)) continue;
		let of = isText ? node.parentElement : (node as Element);
		while (of && of !== root && isInline(of)) of = of.parentElement;
		if (!of) continue;
		range.selectNodeContents(node);
		const rects = isText
			? range.getClientRects()
			: [(node as Element).getBoundingClientRect()];
		const style = getComputedStyle(isText ? (node.parentElement ?? of) : of);
		for (const rect of rects) {
			if (!rect.height || (isText && !rect.width)) continue;
			// A line is as high as it says, not as its letters.
			const lead = isText
				? Math.max(
						0,
						(Number.parseFloat(style.lineHeight) - rect.height) / 2,
					) || 0
				: 0;
			const top = rect.top - lead;
			const bottom = rect.bottom + lead;
			const last = lines.at(-1);
			if (last?.of === of && (rect.top + rect.bottom) / 2 < last.bottom) {
				last.top = Math.min(last.top, top);
				last.bottom = Math.max(last.bottom, bottom);
			} else lines.push({ top, bottom, node: node as Text | Element, of });
		}
	}
	return lines;
}

/** The first letter of a line within its text. */
function startOf(line: Line): number {
	const text = line.node as Text;
	const range = document.createRange();
	const isBefore = (at: number) => {
		for (let i = at; i < text.length; i++) {
			range.setStart(text, i);
			range.setEnd(text, i + 1);
			const rect = [...range.getClientRects()].at(-1);
			if (rect?.width) return (rect.top + rect.bottom) / 2 < line.top;
		}
		return false;
	};
	let low = 0;
	let high = text.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (isBefore(middle)) low = middle + 1;
		else high = middle;
	}
	// Not between the halves of a rare character.
	return /[\uDC00-\uDFFF]/.test(text.data[low] ?? "") ? low - 1 : low;
}

/**
 * Takes what is below `limit` out of the node and returns it, as a node of the
 * same kind; null where nothing of it fits.
 */
function cut(node: HTMLElement, limit: number): HTMLElement | null {
	if (isAtom(node)) return null;
	if (isTable(node)) return cutTable(node, limit);
	const lines = linesOf(node);
	// What is below its last line, such as the edge of a code block, comes along.
	const edge =
		node.getBoundingClientRect().bottom - (lines.at(-1)?.bottom ?? 0);
	const end = limit - Math.max(0, edge);
	let at = lines.findIndex((line) => line.bottom > end + SLACK);
	if (at <= 0) return null;
	const { of } = lines[at];
	const own = lines.filter((line) => line.of === of);
	const first = lines.indexOf(own[0]);
	let before = at - first;
	if (before > 0 && !of.closest("pre")) {
		if (own.length - before < TOGETHER) before = own.length - TOGETHER;
		if (before < TOGETHER) before = 0;
	}
	at = first + before;
	if (at <= 0) return null;

	const line = lines[at];
	const range = document.createRange();
	if (before > 0 && line.node instanceof Text)
		range.setStart(line.node, startOf(line));
	else {
		// Before the whole paragraph, and all that begins with it.
		let whole: Element = of;
		while (
			whole.parentElement &&
			whole.parentElement !== node &&
			whole.parentElement.firstElementChild === whole &&
			!whole.previousSibling?.textContent?.trim()
		)
			whole = whole.parentElement;
		if (whole === node) return null;
		range.setStartBefore(whole);
	}
	range.setEnd(node, node.childNodes.length);
	const inside = before > 0;
	const { textAlign } = getComputedStyle(of);
	const rest = node.cloneNode(false) as HTMLElement;
	rest.append(range.extractContents());
	rest.removeAttribute("id");
	carryOn(node, rest, inside, of);
	// The line that goes on over there is not the last one of the paragraph.
	if (inside && textAlign === "justify")
		(of as HTMLElement).style.textAlignLast = "justify";
	return rest;
}

/** Numbers of lists go on, and half a paragraph has no indent and no marker. */
function carryOn(
	kept: Element,
	rest: HTMLElement,
	inside: boolean,
	of: Element,
) {
	let old: Element | null = kept;
	let next: Element | null = rest;
	while (old && next && old.tagName === next.tagName) {
		const element = next as HTMLElement;
		const halved: boolean = inside && (old === of || old.contains(of));
		if (old instanceof HTMLOListElement) {
			const count = [...old.children].filter(
				(li) => li.tagName === "LI",
			).length;
			(element as HTMLOListElement).start =
				old.start + count - (halved ? 1 : 0);
		}
		if (halved) {
			element.style.marginTop = "0";
			if (old.tagName === "LI") element.style.listStyle = "none";
			if (old === of) element.style.textIndent = "0";
		}
		if (old === of || !halved) break;
		old = old.lastElementChild;
		next = next.firstElementChild;
	}
}

function cutTable(table: HTMLTableElement, limit: number) {
	const rows = [...table.rows];
	const isHead = (row: HTMLTableRowElement | undefined) =>
		Boolean(row) && [...(row?.cells ?? [])].every((c) => c.tagName === "TH");
	const heads = isHead(rows[0]) ? 1 : 0;
	let at = rows.findIndex(
		(row) => row.getBoundingClientRect().bottom > limit + SLACK,
	);
	if (at < 0) return null;
	// Not through a cell that goes over several rows.
	const spans = (index: number) =>
		rows
			.slice(0, index)
			.some((row, i) =>
				[...row.cells].some((cell) => i + cell.rowSpan > index),
			);
	while (at > heads && spans(at)) at--;
	if (at <= heads) return null;
	const rest = table.cloneNode(false) as HTMLTableElement;
	const columns = table.querySelector("colgroup");
	if (columns) rest.append(columns.cloneNode(true));
	const body = document.createElement("tbody");
	if (heads) body.append(rows[0].cloneNode(true));
	body.append(...rows.slice(at));
	rest.append(body);
	return rest;
}

export interface Options {
	/** A new page. `start`: the numbers of pages begin with it. */
	open(start: boolean): Box;
	/** The page is full, or the document over. */
	done(): void;
	signal: AbortSignal;
	/** Called now and then: what is shown can be drawn, a click be heard. */
	rest(): Promise<void>;
}

/** Puts the nodes into pages. They are taken from where they were. */
export async function paginate(nodes: HTMLElement[], options: Options) {
	const queue = [...nodes].reverse();
	let box = options.open(false);
	let started = performance.now();
	const next = (start: boolean) => {
		options.done();
		box = options.open(start);
	};
	const limit = () => box.body.getBoundingClientRect().top + box.height;
	for (let node = queue.pop(); node; node = queue.pop()) {
		if (options.signal.aborted) return;
		if (performance.now() - started > 20) {
			await options.rest();
			started = performance.now();
		}
		const mark = node.getAttribute(BREAK);
		if (mark !== null) {
			// At the very beginning there is nothing to end.
			if (box.body.childElementCount || mark !== "1") next(mark === "1");
			else {
				box.body.closest("[data-page]")?.remove();
				box = options.open(true);
			}
			continue;
		}
		const { body } = box;
		body.append(node);
		const end = limit();
		if (node.getBoundingClientRect().bottom <= end + SLACK) continue;
		const rest = cut(node, end);
		if (rest) queue.push(rest);
		else if (body.firstElementChild === node) {
			// Alone on a page and still too tall: as much smaller as it has to be.
			const { height } = node.getBoundingClientRect();
			node.style.setProperty("zoom", String((box.height - 1) / height));
		} else {
			node.remove();
			queue.push(node);
			let after = node;
			for (
				let last = body.lastElementChild as HTMLElement | null;
				last && last !== body.firstElementChild && staysWith(last, after);
				last = body.lastElementChild as HTMLElement | null
			) {
				last.remove();
				queue.push(last);
				after = last;
			}
		}
		if (queue.length) {
			next(false);
			// Space above belongs between two paragraphs, not at the top of a page.
			const top = queue.at(-1);
			if (top) top.style.marginTop = "0";
		}
	}
	options.done();
}
