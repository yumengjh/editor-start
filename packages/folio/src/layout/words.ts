/** The letters around something that lies over the text: on a page, or measured. */
import type { Block } from "../model/types";
import {
	type AtWords,
	type Letter,
	LetterWords,
	type PageWords,
	type Piece,
} from "./follow";
import type { Box, PageLayout } from "./map";

/** The text size that the numbers are for. */
const BASE = 16;

/** What is not of the text: drawings, buttons, a formula once more in MathML. */
const ASIDE =
	"svg, button, select, textarea, style, script, .katex-mathml, .floats, [data-floats], [data-float-box]";

class DomPiece implements Piece {
	readonly letters: Letter[] = [];
	constructor(
		private readonly node: Node,
		private readonly range: Range,
		private readonly boxOf: (rect: DOMRect) => Box | null,
	) {
		const text = node.textContent ?? "";
		let i = 0;
		for (const char of text) {
			const at = i;
			i += char.length;
			if (!char.trim() || char === "\u200b") continue;
			this.letters.push({ char, box: () => this.of(at, at + char.length) });
		}
	}
	private of(from: number, to: number) {
		this.range.setStart(this.node, from);
		this.range.setEnd(this.node, to);
		return this.boxOf(this.range.getBoundingClientRect());
	}
	box() {
		return this.of(0, this.node.textContent?.length ?? 0);
	}
}

export interface PageAt {
	/** What the text is in: nothing outside of it is read. */
	root: Element;
	/** The block is before this element or, if `isAfter`, after it. */
	at: Node;
	isAfter?: boolean;
	/** Its line, in the coordinates of the viewport. */
	top: number;
	/** The text: how wide it is, and where it begins. */
	text: Element;
	/** What is in this is of another text, such as the other column. */
	isOther?(element: Element): boolean;
}

class DomWords extends LetterWords {
	readonly width: number;
	private readonly walkers: Record<"after" | "before", TreeWalker>;
	private readonly boxOf: (rect: DOMRect) => Box | null;
	private readonly range: Range;

	constructor({ root, at, isAfter, top, text, isOther }: PageAt) {
		super();
		this.isOther = isOther;
		const doc = root.ownerDocument;
		this.range = doc.createRange();
		const frame = text.getBoundingClientRect();
		const size = Number.parseFloat(getComputedStyle(text).fontSize) || BASE;
		// Larger while one draws on it.
		const zoom = frame.width / ((text as HTMLElement).offsetWidth || 1) || 1;
		const unit = (size / BASE) * zoom;
		this.width = frame.width / unit;
		this.boxOf = (rect) =>
			rect.width > 0 && rect.height > 2 * zoom
				? {
						x: (rect.left - frame.left) / unit,
						y: (rect.top - top) / unit,
						w: rect.width / unit,
						h: rect.height / unit,
					}
				: null;
		const walker = () => {
			const made = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
			made.currentNode = at;
			return made;
		};
		this.walkers = { after: walker(), before: walker() };
		if (isAfter) {
			// Past all that is in it.
			let last: Node = at;
			while (last.lastChild) last = last.lastChild;
			this.walkers.after.currentNode = last;
			if (last !== at) {
				this.first = last;
				this.walkers.before.currentNode = last;
			}
		}
	}

	private readonly isOther: PageAt["isOther"];
	/** Already the last text before it. */
	private first: Node | null = null;

	protected next(after: boolean): Piece | null {
		const walker = this.walkers[after ? "after" : "before"];
		for (;;) {
			let node: Node | null = null;
			if (!after && this.first) {
				node = this.first.nodeType === Node.TEXT_NODE ? this.first : null;
				this.first = null;
			}
			node ??= after ? walker.nextNode() : walker.previousNode();
			if (!node) return null;
			const parent = node.parentElement;
			if (!parent || !node.textContent?.trim() || parent.closest(ASIDE))
				continue;
			if (this.isOther?.(parent)) continue;
			const piece = new DomPiece(node, this.range, this.boxOf);
			if (piece.letters.length) return piece;
		}
	}
}

export const pageWords = (at: PageAt): PageWords => new DomWords(at);

/** The same of a page that was measured, for a block with its line there. */
export class LayoutWords extends LetterWords {
	readonly width: number;
	private readonly unit: number;
	private up: number;
	private down: number;

	constructor(
		private readonly layout: PageLayout,
		/** The first block after it, by its number in the layout. */
		private readonly index: number,
		private readonly line: number,
	) {
		super();
		this.width = (layout.width * BASE) / layout.size;
		this.unit = this.width / 100;
		this.up = index - 1;
		this.down = index;
	}

	private inPixels = ({ x, y, w, h }: Box): Box => ({
		x: x * this.unit,
		y: (y - this.line) * this.unit,
		w: w * this.unit,
		h: h * this.unit,
	});

	protected next(after: boolean): Piece | null {
		for (;;) {
			const block = this.layout.blocks[after ? this.down++ : this.up--];
			if (!block) return null;
			if (block.floats) continue;
			const letters: Letter[] = [];
			let i = 0;
			for (const char of block.text) {
				const box = block.letters[i];
				i += char.length;
				if (char.trim())
					letters.push({ char, box: () => box && this.inPixels(box) });
			}
			if (letters.length)
				return { letters, box: () => this.inPixels(block.box) };
		}
	}

	/** Those of a block from one place in its text to another. */
	of(block: string, from: number, to: number): AtWords {
		const count = (text: string) => [...text.replace(/\s+/g, "")].length;
		const { blocks } = this.layout;
		const at = blocks.findIndex(({ id }) => id === block);
		const between = blocks
			.slice(Math.min(at, this.index), Math.max(at, this.index))
			.filter(({ floats }) => !floats)
			.reduce((sum, { text }) => sum + count(text), 0);
		const { text = "" } = blocks[at] ?? {};
		const start =
			(at < this.index ? -between : between) + count(text.slice(0, from));
		return this.words(start, start + count(text.slice(from, to)), false);
	}
}

/** Puts what is in the HTML of these blocks at its words; see `schema.follow`. */
export function followIn(
	root: HTMLElement,
	all: readonly Block[],
	follows: (
		block: Block,
	) => ((element: HTMLElement, block: never, words: PageWords) => void) | null,
	floats: (block: Block) => boolean,
	within: Element = root,
) {
	const blocks = all.filter(floats);
	if (!blocks.some(follows)) return;
	const elements = [...root.querySelectorAll<HTMLElement>(".floats")].filter(
		(element) => !element.parentElement?.closest(".floats"),
	);
	// Something else is there than what these blocks would be.
	if (elements.length !== blocks.length) return;
	elements.forEach((element, i) => {
		const run = follows(blocks[i]);
		if (!run) return;
		const { top } = element.getBoundingClientRect();
		const words = pageWords({ root: within, at: element, top, text: element });
		run(element, blocks[i] as never, words);
	});
}
