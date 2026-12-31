/**
 * Pieces in an editable text (model/pieces.ts): the element that draws one, and
 * what a plugin is given to change it.
 *
 * The element holds its source as text, which is never seen, and what is seen in
 * its shadow root. So whatever reads the text by its offsets (the caret, the
 * selection, the text read back after typing) finds the source and needs to know
 * nothing of what is drawn.
 */
import { getOffsets, rangeForOffsets, setOffsets } from "../dom/selection";
import {
	deleteRange,
	insertRuns,
	lengthOf,
	PIECE_TAG,
	sliceRuns,
	textOf,
	typingMarksAt,
} from "../model/inline";
import { type InlinePiece, pieceNamed, pieceOf } from "../model/pieces";
import type { Run } from "../model/types";
import type { PieceHandle } from "../plugin";

const LOOK = `:host{cursor:default}
span[part]{border-radius:4px;transition:background-color .12s;box-decoration-break:clone;-webkit-box-decoration-break:clone}
@media (hover:hover){:host(:hover) span[part]{background-color:var(--fo-piece-hover,transparent)}}
span[data-open]{background-color:var(--fo-piece-open,#8883)}
span[data-selected]{background-color:var(--fo-piece-selected,Highlight)}
span[data-empty]{display:inline-block;width:1.4em;height:1.1em;vertical-align:-.15em}`;

const sheets = new Map<string, CSSStyleSheet>();

/** One for all of them; browsers without this get a copy in each. */
function dress(root: ShadowRoot, css: string) {
	try {
		let sheet = sheets.get(css);
		if (!sheet) {
			sheet = new CSSStyleSheet();
			sheet.replaceSync(css);
			sheets.set(css, sheet);
		}
		root.adoptedStyleSheets = [sheet];
	} catch {
		const style = document.createElement("style");
		style.textContent = css;
		root.prepend(style);
	}
}

const shown = new Set<PieceElement>();

/** Between a piece and what stands beside it is no place to write. */
export function stepAside(sel = document.getSelection()) {
	if (!sel?.isCollapsed) return;
	const { anchorNode: node, anchorOffset: at } = sel;
	const [before, after] = [node?.childNodes[at - 1], node?.childNodes[at]];
	const isEdge = (each?: ChildNode) =>
		each instanceof Element && each.hasAttribute("data-fo-beside");
	if (after instanceof PieceElement && isEdge(before))
		sel.collapse(node, at - 1);
	else if (before instanceof PieceElement && isEdge(after))
		sel.collapse(node, at + 1);
}

/** Browsers do not mark as selected what is in there. */
function markSelected() {
	const sel = document.getSelection();
	stepAside(sel);
	const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
	for (const piece of shown)
		piece.flag("selected", Boolean(range?.intersectsNode(piece)));
}

/** A server has no such class, and none of this is asked of it. */
const Base = (
	typeof HTMLElement === "undefined" ? class {} : HTMLElement
) as typeof HTMLElement;

export class PieceElement extends Base {
	private box: HTMLElement | null = null;
	private drawn: string | null = null;

	connectedCallback() {
		if (!this.box) {
			const root = this.attachShadow({ mode: "open" });
			this.box = document.createElement("span");
			this.box.setAttribute("part", "piece");
			root.append(this.box);
			dress(root, LOOK + (this.piece?.css ?? ""));
		}
		if (!shown.size) document.addEventListener("selectionchange", markSelected);
		shown.add(this);
		if (this.drawn === null) this.draw(null);
	}

	disconnectedCallback() {
		shown.delete(this);
		if (!shown.size)
			document.removeEventListener("selectionchange", markSelected);
	}

	private get piece() {
		return pieceNamed(this.dataset.piece) as
			| (InlinePiece & { css?: string })
			| undefined;
	}

	/** This instead of its source, or that. */
	draw(draft: string | null) {
		const text = draft ?? this.textContent ?? "";
		if (!this.box || text === this.drawn) return;
		this.drawn = text;
		this.flag("empty", !text);
		const html = text && this.piece?.view?.(text);
		if (html) this.box.innerHTML = html;
		else this.box.textContent = text;
	}

	flag(name: "open" | "selected" | "empty", on: boolean) {
		this.box?.toggleAttribute(`data-${name}`, on);
	}
}

export function definePieceElement() {
	if (typeof customElements === "undefined") return;
	if (!customElements.get(PIECE_TAG))
		customElements.define(PIECE_TAG, PieceElement);
}

/** The editable text, as far as it is needed here. */
export interface PieceHost {
	el: HTMLElement;
	runs(): Run[];
	/** Show and report another text, as one step to undo. */
	step(runs: Run[], caret: number): void;
}

/** What the plugin has while it is open; `el` is in the text of `host`. */
export function handleOf(
	host: PieceHost,
	el: PieceElement,
	/** Whether the text had the focus, to give it back. */
	wrote: boolean,
): PieceHandle {
	const root = host.el;
	const key = el.dataset.piece as string;
	let text = el.textContent ?? "";
	let current = el;
	let draft: string | null = null;
	const all = () => [
		...root.querySelectorAll<PieceElement>(
			`${PIECE_TAG}[data-piece="${CSS.escape(key)}"]`,
		),
	];
	let index = all().indexOf(el);
	const offsetOf = (piece: Element) => {
		const range = document.createRange();
		range.selectNodeContents(root);
		range.setEndBefore(piece);
		return range.toString().length;
	};
	let from = offsetOf(el);
	let caret = from + text.length;
	/** The text may have been drawn anew since, with a change from elsewhere. */
	const find = () => {
		if (current.isConnected) return current;
		if (text) {
			const same = all().filter((each) => each.textContent === text);
			const next = all()[index];
			const found = same.includes(next) ? next : same[0];
			if (!found) return null;
			current = found;
		} else
			current = placePiece(root, key, Math.min(from, lengthOf(host.runs())));
		current.draw(draft);
		current.flag("open", true);
		return current;
	};
	el.flag("open", true);
	return {
		get text() {
			return text;
		},
		blockId: root.closest<HTMLElement>(".fo-blk")?.dataset.blockId ?? "",
		get element() {
			return find() ?? root;
		},
		draft(next) {
			draft = next;
			find()?.draw(next);
		},
		write(next) {
			const piece = find();
			const clean = next.replace(/\s+/g, " ").trim();
			draft = null;
			if (!piece) return;
			from = offsetOf(piece);
			caret = from + clean.length;
			index = all().indexOf(piece);
			piece.flag("open", false);
			if (clean === text) {
				piece.draw(null);
				if (!text) piece.remove();
				return;
			}
			const runs = host.runs();
			const end = from + text.length;
			// It says something else by now: nothing of that is to be lost.
			if (textOf(sliceRuns(runs, from, end)) !== text) return;
			const old = text && sliceRuns(runs, from, end)[0]?.marks;
			const rest = deleteRange(runs, from, end);
			const marks = { ...(old || typingMarksAt(runs, from)), [key]: true };
			const made = clean
				? insertRuns(rest, from, [{ text: clean, marks }])
				: rest;
			if (!clean) piece.remove();
			// A space may have come before it.
			caret += textOf(made).slice(from).startsWith(clean) ? 0 : 1;
			text = clean;
			host.step(made, caret);
		},
		leave() {
			current.flag("open", false);
			if (!wrote) return;
			root.focus({ preventScroll: true });
			setOffsets(root, Math.min(caret, lengthOf(host.runs())));
		},
	};
}

/** An empty one, only to be seen: the document knows nothing of it. */
export function placePiece(root: HTMLElement, key: string, offset: number) {
	const piece = document.createElement(PIECE_TAG) as PieceElement;
	piece.dataset.piece = key;
	piece.contentEditable = "false";
	rangeForOffsets(root, offset).insertNode(piece);
	return piece;
}

/** The one beside the caret, first of all behind it. */
export function pieceAtCaret(root: HTMLElement, runs: Run[], key: string) {
	const at = getOffsets(root);
	if (!at || at.start !== at.end) return null;
	let pos = 0;
	let index = -1;
	let found: number | null = null;
	for (const run of runs) {
		const end = pos + run.text.length;
		const named = pieceOf(run.marks)?.key === key;
		if (named) index++;
		if (named && (pos === at.start || end === at.start)) found = index;
		pos = end;
	}
	return found === null
		? null
		: (root.querySelectorAll<PieceElement>(
				`${PIECE_TAG}[data-piece="${CSS.escape(key)}"]`,
			)[found] ?? null);
}
