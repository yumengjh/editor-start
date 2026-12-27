/**
 * Editor-managed cross-block text selection (docs/design/2026-12-08-large-
 * doc-collab-design.md, 「选区模型与跨块选区」; docs/design/ime-spike.md).
 *
 * Inside one block the browser's selection is used. The store holds a text
 * selection only once it spans blocks: a drag leaves its start block, Shift +
 * arrow crosses a block edge, Shift + click lands in another block, or the
 * API sets one. Meanwhile keyboard focus stays in the block that holds the
 * range start, with the native caret collapsed (and hidden) there, so typing
 * and IME input can delete the range at keydown and carry on natively.
 */

import { type PastePayload, readClipboard, textPayload } from "../../dom/paste";
import {
	getAnchorFocus,
	lineHeight,
	offsetAtX,
	offsetFromPoint,
	offsetOnFirstLine,
	offsetOnLastLine,
	pointRect,
	setAnchorFocus,
	setOffsets,
} from "../../dom/selection";
import { lengthOf, textOf } from "../../model/inline";
import type { Block } from "../../model/types";
import { splitBlock, writeBlocksToClipboard } from "../../store/commands";
import type { TextPoint } from "../../store/selection";
import type { EditorStore } from "../../store/store";
import { type RichController, richControllers } from "../RichText";
import {
	blockIdAtNode,
	scrollAtEdge,
	scrollport,
} from "../virtual/blockGeometry";
import { isBlockShortcut, isImeKey, isPrintable, isShortcut } from "./keys";
import {
	deleteTextRange,
	holderOf,
	isTextBlock,
	sliceTextRange,
} from "./model";
import { SelectionPainter, TEXT_RICH } from "./paint";

/** Which input deleted the selection. */
export type DeletePath =
	| "keydown-printable"
	| "keydown-ime"
	| "compositionstart"
	| "beforeinput"
	| "backspace"
	| "delete"
	| "enter"
	| "cut"
	| "paste";

export interface DeleteRecord {
	path: DeletePath;
	/** Block holding the caret afterwards, and the caret offset. */
	blockId: string;
	offset: number;
	removed: string[];
	/** Focus was not in the caret block and had to move (should not happen). */
	focusMoved: boolean;
}

export interface SelectionHost {
	root: HTMLElement;
	overlay(): HTMLElement | null;
	/** Block under a viewport point (clamped to the scrollport), mounted or not. */
	blockAt(x: number, y: number): string | null;
	scroller(): HTMLElement | null;
	readOnly(): boolean;
}

interface Drag {
	pointerId: number;
	startId: string;
	startRich: HTMLElement;
	anchor: TextPoint | null;
	managed: boolean;
	x: number;
	y: number;
}

const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const stepBack = (text: string, offset: number) =>
	offset >= 2 && isLow(text.charCodeAt(offset - 1)) ? offset - 2 : offset - 1;
const stepForward = (text: string, offset: number) =>
	offset + 2 <= text.length && isLow(text.charCodeAt(offset + 1))
		? offset + 2
		: offset + 1;

function stop(e: Event) {
	e.preventDefault();
	e.stopPropagation();
}

/** How long iOS may take to open its edit menu after a touch. */
const SETTLE_MS = 350;

/** Dispatched on the block list after a cross-block selection is deleted. */
export const DELETE_EVENT = "folio:selectiondelete";

const controllers = new WeakMap<EditorStore, TextSelectionController>();

/** The selection controller of the block list showing `store`, if mounted. */
export function selectionController(store: EditorStore) {
	return controllers.get(store);
}

export class TextSelectionController {
	/** The last deletion (debugging and tests). */
	lastDelete: DeleteRecord | null = null;
	/** Times a deletion found focus outside the caret block. */
	focusMoves = 0;
	private host: SelectionHost | null = null;
	private painter: SelectionPainter | null = null;
	private drag: Drag | null = null;
	private frame = 0;
	/** Remembered x for consecutive Shift + ↑/↓. */
	private goalX: number | null = null;
	private suppressMouseDown = false;
	private scheduled = false;
	private observer: MutationObserver | null = null;
	/** A finger holds one end of the selection (ui/TouchSelection). */
	private held = false;
	/** Timer that puts the caret back after a touch. */
	private settling = 0;

	constructor(private readonly store: EditorStore) {}

	/* ------------------------------ lifecycle ------------------------------ */

	attach(host: SelectionHost): () => void {
		this.host = host;
		controllers.set(this.store, this);
		const { root } = host;
		const doc = root.ownerDocument;
		const view = doc.defaultView;
		this.painter = new SelectionPainter(root, host.overlay);
		const scroller = host.scroller();
		const unsubscribe = this.store.subscribe((changed) => {
			if (changed.has("selection")) {
				if (this.store.state.selection?.kind !== "text") this.goalX = null;
				this.watchDom();
				this.schedule();
			}
		});
		const resize =
			view && "ResizeObserver" in view
				? new view.ResizeObserver(() => this.schedule())
				: null;
		resize?.observe(root);
		root.addEventListener("keydown", this.onKeyDown, true);
		root.addEventListener("beforeinput", this.onBeforeInput, true);
		root.addEventListener("compositionstart", this.onCompositionStart, true);
		root.addEventListener("copy", this.onCopy, true);
		root.addEventListener("cut", this.onCut, true);
		root.addEventListener("paste", this.onPaste, true);
		root.addEventListener("beforecopy", this.onBeforeClipboard, true);
		root.addEventListener("beforecut", this.onBeforeClipboard, true);
		root.addEventListener("mousedown", this.onMouseDown, true);
		view?.addEventListener("pointermove", this.onPointerMove);
		view?.addEventListener("pointerup", this.onPointerUp);
		view?.addEventListener("pointercancel", this.onPointerUp);
		view?.addEventListener("mousemove", this.onMouseMove, { passive: false });
		view?.addEventListener("blur", this.endDrag);
		scroller?.addEventListener("scroll", this.onScroll, { passive: true });
		this.watchDom();
		this.schedule();
		return () => {
			unsubscribe();
			this.settle();
			resize?.disconnect();
			this.observer?.disconnect();
			this.observer = null;
			root.removeEventListener("keydown", this.onKeyDown, true);
			root.removeEventListener("beforeinput", this.onBeforeInput, true);
			root.removeEventListener(
				"compositionstart",
				this.onCompositionStart,
				true,
			);
			root.removeEventListener("copy", this.onCopy, true);
			root.removeEventListener("cut", this.onCut, true);
			root.removeEventListener("paste", this.onPaste, true);
			root.removeEventListener("beforecopy", this.onBeforeClipboard, true);
			root.removeEventListener("beforecut", this.onBeforeClipboard, true);
			root.removeEventListener("mousedown", this.onMouseDown, true);
			view?.removeEventListener("pointermove", this.onPointerMove);
			view?.removeEventListener("pointerup", this.onPointerUp);
			view?.removeEventListener("pointercancel", this.onPointerUp);
			view?.removeEventListener("mousemove", this.onMouseMove);
			view?.removeEventListener("blur", this.endDrag);
			scroller?.removeEventListener("scroll", this.onScroll);
			this.endDrag();
			this.painter?.clear();
			this.painter = null;
			if (controllers.get(this.store) === this) controllers.delete(this.store);
			this.host = null;
		};
	}

	/** Text of each painted range (tests and debugging). */
	painted(): string[] {
		return this.painter?.painted ?? [];
	}

	/** Watch the list's DOM only while there is something to paint. */
	private watchDom() {
		const root = this.host?.root;
		const active = this.store.state.selection?.kind === "text";
		if (!root || active === Boolean(this.observer)) return;
		if (!active) {
			this.observer?.disconnect();
			this.observer = null;
			return;
		}
		const view = root.ownerDocument.defaultView;
		if (!view) return;
		this.observer = new view.MutationObserver((records) => {
			const overlay = this.host?.overlay();
			if (overlay && records.every((r) => overlay.contains(r.target))) return;
			// Newly mounted blocks are painted before the next frame.
			this.schedule();
		});
		this.observer.observe(root, {
			subtree: true,
			childList: true,
			characterData: true,
		});
	}

	/** Paint (and keep focus at the range start) in a microtask, after React commits. */
	private schedule() {
		if (this.scheduled) return;
		this.scheduled = true;
		queueMicrotask(() => {
			this.scheduled = false;
			this.ensureFocus();
			this.painter?.paint({
				blocks: this.store.state.blocks,
				range: this.store.textRange(),
				indexOf: (id) => this.store.indexOf(id),
			});
		});
	}

	/* ------------------------------- helpers ------------------------------- */

	private richOf(id: string): HTMLElement | null {
		const root = this.host?.root;
		if (!root) return null;
		const view = root.ownerDocument.defaultView;
		const escaped = view ? view.CSS.escape(id) : id;
		return root.querySelector<HTMLElement>(
			`.fo-blk[data-block-id="${escaped}"] > ${TEXT_RICH}`,
		);
	}

	private controllerOf(id: string): RichController | undefined {
		const rich = this.richOf(id);
		return rich ? richControllers.get(rich) : undefined;
	}

	/** The text block editable that holds focus, if it is one of ours. */
	private activeRich(): HTMLElement | null {
		const root = this.host?.root;
		const active = root?.ownerDocument.activeElement;
		return active instanceof HTMLElement &&
			root?.contains(active) &&
			active.matches(TEXT_RICH)
			? active
			: null;
	}

	/**
	 * Focus invariant: while a text selection is active (and not being
	 * dragged), focus is in the block holding the range start, with the
	 * native caret collapsed at the start point.
	 */
	private ensureFocus() {
		if (this.drag?.managed || this.held) return;
		const range = this.store.textRange();
		if (!range) return;
		const holder = holderOf(this.store.state.blocks, range);
		if (!holder) {
			// Nothing to hold the caret (only non-text blocks at both ends).
			const blocks = this.store.state.blocks;
			this.store.selectBlocks(
				blocks[range.startIndex].id,
				blocks[range.endIndex].id,
			);
			return;
		}
		const rich = this.richOf(holder.blockId);
		if (!rich) return; // mounts with the pins; painted (and focused) then
		if (rich.ownerDocument.activeElement !== rich)
			rich.focus({ preventScroll: true });
		if (this.settling) return;
		const now = getAnchorFocus(rich);
		if (!now || now.anchor !== holder.offset || now.focus !== holder.offset)
			setOffsets(rich, holder.offset);
	}

	/** Keep the moving end of the selection in view. */
	private reveal(point: TextPoint) {
		const rich = this.richOf(point.blockId);
		const scroller = this.host?.scroller();
		if (!rich || !scroller) {
			this.store.scrollToBlock(point.blockId);
			return;
		}
		const rect = pointRect(rich, point.offset);
		const { top, bottom } = scrollport(scroller);
		const margin = 40;
		if (rect.top < top + margin) scroller.scrollTop -= top + margin - rect.top;
		else if (rect.bottom > bottom - margin)
			scroller.scrollTop += rect.bottom - (bottom - margin);
	}

	/** Text point under a viewport point, for drags and Shift + click. */
	private pointAt(x: number, y: number): TextPoint | null {
		const host = this.host;
		if (!host) return null;
		const scroller = host.scroller();
		if (scroller) {
			const port = scrollport(scroller);
			y = Math.max(port.top + 1, Math.min(port.bottom - 2, y));
		}
		const id = host.blockAt(x, y);
		if (!id) return null;
		const block = this.store.get(id);
		if (!isTextBlock(block)) return { blockId: id, offset: 0 };
		const rich = this.richOf(id);
		const length = lengthOf(block?.content);
		if (!rich) return { blockId: id, offset: 0 };
		const box = rich.getBoundingClientRect();
		if (y < box.top) return { blockId: id, offset: 0 };
		if (y > box.bottom) return { blockId: id, offset: length };
		const cx = Math.max(box.left + 1, Math.min(box.right - 1, x));
		const cy = Math.max(box.top + 1, Math.min(box.bottom - 1, y));
		const offset = offsetFromPoint(rich, cx, cy);
		return {
			blockId: id,
			offset: Math.min(offset ?? (x < box.left ? 0 : length), length),
		};
	}

	/* -------------------------------- touch -------------------------------- */

	/**
	 * Select from `anchor` to a viewport point, for an end held by a finger.
	 * Focus stays where it is until `release()`. Returns the point; in the
	 * anchor's own block nothing is selected here, that is the browser's part.
	 */
	hold(anchor: TextPoint, x: number, y: number): TextPoint | null {
		const hit = this.pointAt(x, y);
		if (!hit) return null;
		this.held = true;
		this.settle();
		if (hit.blockId === anchor.blockId) this.store.clearSelection();
		else this.store.selectText(anchor, hit);
		return hit;
	}

	/** The finger is up: focus moves to the start of the range. */
	release() {
		if (!this.held) return;
		this.held = false;
		if (!this.store.textRange()) return;
		// iOS opens its edit menu, over the selected text, for a caret it finds
		// when a touch ends. Focus moves now, the caret follows a moment later.
		this.settling = window.setTimeout(() => {
			this.settling = 0;
			this.schedule();
		}, SETTLE_MS);
		this.ensureFocus();
		document.getSelection()?.removeAllRanges();
	}

	private settle() {
		window.clearTimeout(this.settling);
		this.settling = 0;
	}

	/** Select within one block, with the browser's own selection. */
	selectNative(anchor: TextPoint, focus: number) {
		const rich = this.richOf(anchor.blockId);
		if (!rich) return;
		if (rich.ownerDocument.activeElement !== rich)
			rich.focus({ preventScroll: true });
		setAnchorFocus(rich, anchor.offset, focus);
	}

	/** Where a text point, or its `whole` block, is on screen, if it is mounted. */
	rectOf(point: TextPoint, whole = false): DOMRect | null {
		const rich = whole ? null : this.richOf(point.blockId);
		if (rich) return pointRect(rich, point.offset);
		const root = this.host?.root;
		return (
			root
				?.querySelector(`.fo-blk[data-block-id="${CSS.escape(point.blockId)}"]`)
				?.getBoundingClientRect() ?? null
		);
	}

	/* ------------------------------- deletion ------------------------------ */

	/**
	 * Delete the selected range now: the model, and the DOM of the block
	 * keeping the caret, before this returns (an IME composition may start
	 * right after the keydown that called it). With `joinNext`, the text typed
	 * next in that block joins this undo step. Returns the caret.
	 */
	deleteSelection(path: DeletePath, joinNext = false): TextPoint | null {
		const store = this.store;
		const range = store.textRange();
		if (!range) return null;
		const blocks = store.state.blocks;
		const edit = deleteTextRange(blocks, range);
		const { caret } = edit;
		const rich = this.richOf(caret.blockId);
		const controller = rich ? richControllers.get(rich) : undefined;
		const focusMoved = Boolean(
			rich && rich.ownerDocument.activeElement !== rich,
		);
		if (focusMoved) this.focusMoves++;
		// Start block DOM first, without onChange: the commit below passes the
		// same runs, so React does not repaint this block afterwards.
		controller?.replace(edit.runs, caret.offset);
		if (isTextBlock(blocks[range.startIndex]))
			store.caret = {
				blockId: range.start.blockId,
				position: range.start.offset,
			};
		const kept = new Set(edit.blocks.map((b) => b.id));
		const removed: string[] = [];
		for (let i = edit.index; i < edit.index + edit.count; i++)
			if (!kept.has(blocks[i].id)) removed.push(blocks[i].id);
		store.splice(edit.index, edit.count, edit.blocks, {
			joinNext: joinNext ? `text:${caret.blockId}` : undefined,
			focus: controller
				? undefined
				: { blockId: caret.blockId, position: caret.offset },
		});
		store.caret = { blockId: caret.blockId, position: caret.offset };
		store.clearSelection();
		this.lastDelete = {
			path,
			blockId: caret.blockId,
			offset: caret.offset,
			removed,
			focusMoved,
		};
		// Which input deleted the range: for debugging IME behaviour per browser.
		this.host?.root.dispatchEvent(
			new CustomEvent<DeleteRecord>(DELETE_EVENT, { detail: this.lastDelete }),
		);
		return caret;
	}

	/** Delete the selection, then paste at the caret, as one undo step. */
	private replaceWith(path: DeletePath, payload: PastePayload | null) {
		this.store.transact(() => {
			const caret = this.deleteSelection(path);
			if (caret && payload) this.controllerOf(caret.blockId)?.paste(payload);
		});
	}

	/* ------------------------------- keyboard ------------------------------ */

	private onKeyDown = (e: KeyboardEvent) => {
		if (!this.host || this.host.readOnly() || e.defaultPrevented) return;
		if (this.store.state.selection?.kind !== "text") {
			this.crossFromNative(e);
			return;
		}
		if (e.isComposing) return;
		if (isImeKey(e)) {
			// Never preventDefault: the IME already took this key.
			this.deleteSelection("keydown-ime", true);
			return;
		}
		// Other keys an IME reports as 229 (Shift, arrows…) type nothing.
		if (e.keyCode === 229) return;
		const key = e.key;
		const mod = isShortcut(e);
		if (key === "Backspace" || key === "Delete") {
			stop(e);
			this.deleteSelection(key === "Backspace" ? "backspace" : "delete");
			return;
		}
		if (key === "Enter" && !mod) {
			stop(e);
			this.store.transact(() => {
				const caret = this.deleteSelection("enter");
				if (!caret) return;
				if (e.shiftKey) this.controllerOf(caret.blockId)?.insertText("\n");
				else splitBlock(this.store, caret.blockId, caret.offset, caret.offset);
			});
			return;
		}
		if (key.startsWith("Arrow")) {
			stop(e);
			if (e.shiftKey && !mod && !e.altKey) this.extend(key);
			else if (!(e.altKey && e.shiftKey))
				this.collapse(
					key === "ArrowLeft" || key === "ArrowUp" ? "start" : "end",
				);
			return;
		}
		if (key === "Escape") {
			stop(e);
			this.toBlockSelection();
			return;
		}
		if (key === "Tab") {
			stop(e);
			return;
		}
		if (["Home", "End", "PageUp", "PageDown"].includes(key)) {
			// Collapse, then let the browser / block list move the caret.
			this.collapse(key === "Home" || key === "PageUp" ? "start" : "end");
			return;
		}
		if (mod) {
			if (key.toLowerCase() === "a" && !e.altKey && !e.shiftKey) {
				stop(e);
				this.activeRich()?.blur();
				this.store.selectAllBlocks();
			} else if (isBlockShortcut(e)) stop(e);
			// Clipboard, undo, formatting, find…: their own handlers follow.
			return;
		}
		if (isPrintable(e)) {
			// Delete now; the browser inserts the character natively at the start.
			this.deleteSelection("keydown-printable", true);
		}
		// Modifiers, F-keys, "Unidentified": leave the selection alone.
	};

	/** Shift + arrow at a block edge in a native selection: go managed. */
	private crossFromNative(e: KeyboardEvent) {
		if (
			!e.shiftKey ||
			e.altKey ||
			e.metaKey ||
			e.ctrlKey ||
			e.isComposing ||
			e.keyCode === 229 ||
			!e.key.startsWith("Arrow")
		)
			return;
		const rich = this.activeRich();
		const root = this.host?.root;
		if (!rich || !root || e.target !== rich) return;
		const id = blockIdAtNode(root, rich);
		const position = getAnchorFocus(rich);
		if (!id || !position) return;
		const blocks = this.store.state.blocks;
		const index = this.store.indexOf(id);
		const length = lengthOf(blocks[index]?.content);
		const prev = blocks[index - 1];
		const next = blocks[index + 1];
		let target: TextPoint | null = null;
		if (e.key === "ArrowRight" && position.focus === length && next)
			target = { blockId: next.id, offset: 0 };
		else if (e.key === "ArrowLeft" && position.focus === 0 && prev)
			target = { blockId: prev.id, offset: lengthOf(prev.content) };
		else if (
			e.key === "ArrowDown" &&
			next &&
			offsetOnLastLine(rich, position.focus)
		) {
			this.goalX = pointRect(rich, position.focus).left;
			target = this.lineInto(next, this.goalX, "top");
		} else if (
			e.key === "ArrowUp" &&
			prev &&
			offsetOnFirstLine(rich, position.focus)
		) {
			this.goalX = pointRect(rich, position.focus).left;
			target = this.lineInto(prev, this.goalX, "bottom");
		}
		if (!target) return;
		stop(e);
		const goal = this.goalX;
		this.store.selectText({ blockId: id, offset: position.anchor }, target);
		this.goalX = goal;
		this.reveal(target);
	}

	/** Point at x on the first (`top`) or last line of a neighbouring block. */
	private lineInto(block: Block, x: number, edge: "top" | "bottom"): TextPoint {
		const length = lengthOf(block.content);
		if (!isTextBlock(block)) return { blockId: block.id, offset: 0 };
		const rich = this.richOf(block.id);
		if (!rich)
			return { blockId: block.id, offset: edge === "top" ? 0 : length };
		const scroller = this.host?.scroller();
		if (scroller) {
			const box = rich.getBoundingClientRect();
			const port = scrollport(scroller);
			// Offsets from a point need the line on screen.
			if (box.bottom > port.bottom || box.top < port.top)
				rich.scrollIntoView({ block: "nearest" });
		}
		return {
			blockId: block.id,
			offset: Math.min(offsetAtX(rich, x, edge), length),
		};
	}

	/** Shift + arrow on a managed selection: move its focus end. */
	private extend(key: string) {
		const selection = this.store.state.selection;
		if (selection?.kind !== "text") return;
		const blocks = this.store.state.blocks;
		const focus = selection.focus;
		const index = this.store.indexOf(focus.blockId);
		const block = blocks[index];
		const prev = blocks[index - 1];
		const following = blocks[index + 1];
		const text = isTextBlock(block) ? textOf(block.content) : "";
		let next: TextPoint = focus;
		if (key === "ArrowLeft" || key === "ArrowRight") {
			this.goalX = null;
			if (key === "ArrowLeft") {
				if (focus.offset > 0)
					next = {
						blockId: focus.blockId,
						offset: stepBack(text, focus.offset),
					};
				else if (prev)
					next = { blockId: prev.id, offset: lengthOf(prev.content) };
			} else if (focus.offset < text.length)
				next = {
					blockId: focus.blockId,
					offset: stepForward(text, focus.offset),
				};
			else if (following) next = { blockId: following.id, offset: 0 };
		} else {
			const up = key === "ArrowUp";
			const rich = isTextBlock(block) ? this.richOf(focus.blockId) : null;
			let moved = false;
			if (rich) {
				const rect = pointRect(rich, focus.offset);
				const x = this.goalX ?? rect.left;
				this.goalX = x;
				const lh = lineHeight(rich);
				const y = up ? rect.top - lh / 2 : rect.bottom + lh / 2;
				const box = rich.getBoundingClientRect();
				if (y > box.top && y < box.bottom) {
					const offset = offsetFromPoint(
						rich,
						Math.max(box.left + 1, Math.min(box.right - 1, x)),
						y,
					);
					if (offset !== null) {
						next = { blockId: focus.blockId, offset };
						moved = true;
					}
				}
			}
			if (!moved) {
				const x = this.goalX ?? 0;
				if (up)
					next = prev
						? this.lineInto(prev, x, "bottom")
						: { blockId: focus.blockId, offset: 0 };
				else
					next = following
						? this.lineInto(following, x, "top")
						: { blockId: focus.blockId, offset: text.length };
			}
		}
		const goal = this.goalX;
		const anchor = selection.anchor;
		if (next.blockId === anchor.blockId) {
			// Back in the anchor block: the browser's selection again.
			this.store.clearSelection();
			const rich = this.richOf(anchor.blockId);
			if (rich) {
				rich.focus({ preventScroll: true });
				setAnchorFocus(rich, anchor.offset, next.offset);
			}
			return;
		}
		this.store.selectText(anchor, next);
		this.goalX = goal;
		this.reveal(next);
	}

	/** Collapse to the start or end of the range (the caret goes there). */
	private collapse(which: "start" | "end") {
		const range = this.store.textRange();
		if (!range) return;
		const blocks = this.store.state.blocks;
		let point = which === "start" ? range.start : range.end;
		if (!isTextBlock(blocks[this.store.indexOf(point.blockId)]))
			point = holderOf(blocks, range) ?? point;
		this.store.clearSelection();
		this.store.focus(point.blockId, point.offset);
	}

	/** Esc: select the touched blocks instead. */
	toBlockSelection() {
		const range = this.store.textRange();
		if (!range) return;
		const blocks = this.store.state.blocks;
		this.activeRich()?.blur();
		this.store.selectBlocks(
			blocks[range.startIndex].id,
			blocks[range.endIndex].id,
		);
	}

	/* ----------------------------- input events ---------------------------- */

	/** Fallback: an IME started without a keydown that deleted the range. */
	private onCompositionStart = () => {
		if (this.store.state.selection?.kind === "text" && !this.host?.readOnly())
			this.deleteSelection("compositionstart", true);
	};

	/** Fallback: input without a keydown (emoji picker, dictation, menus). */
	private onBeforeInput = (e: InputEvent) => {
		if (this.store.state.selection?.kind !== "text" || this.host?.readOnly())
			return;
		const type = e.inputType;
		if (type.startsWith("format") || type.startsWith("history")) return;
		if (type === "insertCompositionText") {
			this.deleteSelection("compositionstart", true);
			return;
		}
		stop(e);
		const data = e.data;
		const transfer = e.dataTransfer;
		this.store.transact(() => {
			const caret = this.deleteSelection("beforeinput");
			if (!caret || !type.startsWith("insert")) return;
			const controller = this.controllerOf(caret.blockId);
			if (type === "insertParagraph")
				splitBlock(this.store, caret.blockId, caret.offset, caret.offset);
			else if (type === "insertLineBreak") controller?.insertText("\n");
			else if (transfer) {
				const payload = readClipboard(transfer, this.store.readPasted);
				if (payload) controller?.paste(payload);
			} else if (data && /\n[^\n]/.test(data)) {
				const payload = textPayload(data, this.store.readPasted);
				if (payload) controller?.paste(payload);
			} else if (data) controller?.insertText(data);
		});
	};

	/* ------------------------------ clipboard ------------------------------ */

	/** Tells WebKit that copy / cut are available although the native caret is collapsed. */
	private onBeforeClipboard = (e: Event) => {
		if (this.store.state.selection?.kind === "text") e.preventDefault();
	};

	private writeClipboard(e: ClipboardEvent) {
		const range = this.store.textRange();
		if (!range || !e.clipboardData) return false;
		stop(e);
		const blocks = this.store.state.blocks;
		writeBlocksToClipboard(
			this.store,
			sliceTextRange(blocks, range),
			e.clipboardData,
		);
		return true;
	}

	private onCopy = (e: ClipboardEvent) => {
		this.writeClipboard(e);
	};

	private onCut = (e: ClipboardEvent) => {
		if (this.writeClipboard(e) && !this.host?.readOnly())
			this.deleteSelection("cut");
	};

	private onPaste = (e: ClipboardEvent) => {
		if (this.store.state.selection?.kind !== "text" || this.host?.readOnly())
			return;
		stop(e);
		this.replaceWith(
			"paste",
			e.clipboardData
				? readClipboard(e.clipboardData, this.store.readPasted)
				: null,
		);
	};

	/* ------------------------------- pointer ------------------------------- */

	/**
	 * Called by the block list for every primary press. Returns true when the
	 * press is a text press (drag or Shift + click) that this controller
	 * handles; the block list then does not start a block drag.
	 */
	pointerDown(e: PointerEvent): boolean {
		const host = this.host;
		this.suppressMouseDown = false;
		if (!host || host.readOnly() || e.button !== 0) return false;
		const root = host.root;
		const target = e.target instanceof Element ? e.target : null;
		const rich = target?.closest<HTMLElement>("[data-rich]") ?? null;
		const textRich =
			rich && root.contains(rich) && rich.matches(TEXT_RICH) ? rich : null;
		const selection = this.store.state.selection;
		if (e.shiftKey && selection?.kind === "blocks") {
			const id = host.blockAt(e.clientX, e.clientY);
			if (!id) return false;
			e.preventDefault();
			this.suppressMouseDown = true;
			this.store.selectBlocks(selection.anchor, id);
			return true;
		}
		if (e.shiftKey) {
			const anchor = this.shiftAnchor();
			const hit = anchor && this.pointAt(e.clientX, e.clientY);
			if (anchor && hit) {
				if (hit.blockId !== anchor.blockId) {
					e.preventDefault();
					this.suppressMouseDown = true;
					this.store.selectText(anchor, hit);
					return true;
				}
				if (selection?.kind === "text") {
					e.preventDefault();
					this.suppressMouseDown = true;
					this.store.clearSelection();
					const anchorRich = this.richOf(anchor.blockId);
					if (anchorRich) {
						anchorRich.focus({ preventScroll: true });
						setAnchorFocus(anchorRich, anchor.offset, hit.offset);
					}
					return true;
				}
			}
		}
		if (selection?.kind === "text") this.store.clearSelection();
		if (!textRich) return false;
		const id = blockIdAtNode(root, textRich);
		if (!id) return false;
		this.endDrag();
		this.drag = {
			pointerId: e.pointerId,
			startId: id,
			startRich: textRich,
			anchor: null,
			managed: false,
			x: e.clientX,
			y: e.clientY,
		};
		return true;
	}

	/** Anchor for Shift + click: the managed anchor, or the native one in the focused block. */
	private shiftAnchor(): TextPoint | null {
		const selection = this.store.state.selection;
		if (selection?.kind === "text") return selection.anchor;
		if (selection) return null;
		const rich = this.activeRich();
		const root = this.host?.root;
		const id = rich && root ? blockIdAtNode(root, rich) : null;
		const position = rich ? getAnchorFocus(rich) : null;
		return id && position ? { blockId: id, offset: position.anchor } : null;
	}

	/** Shift + click handled at pointerdown: keep the browser from extending its selection. */
	private onMouseDown = (e: MouseEvent) => {
		if (!this.suppressMouseDown) return;
		this.suppressMouseDown = false;
		e.preventDefault();
	};

	/** Once a drag is ours, the browser must not extend its own selection. */
	private onMouseMove = (e: MouseEvent) => {
		if (this.drag?.managed) e.preventDefault();
	};

	private onPointerMove = (e: PointerEvent) => {
		const drag = this.drag;
		if (!drag || e.pointerId !== drag.pointerId) return;
		if (!(e.buttons & 1)) {
			this.endDrag();
			return;
		}
		drag.x = e.clientX;
		drag.y = e.clientY;
		this.updateDrag();
		const view = this.host?.root.ownerDocument.defaultView;
		if (drag.managed && !this.frame && view)
			this.frame = view.requestAnimationFrame(this.tick);
	};

	private onPointerUp = (e: PointerEvent) => {
		if (this.drag?.pointerId === e.pointerId) this.endDrag();
	};

	private onScroll = () => {
		if (this.drag?.managed) this.updateDrag();
	};

	/** Auto-scroll while the pointer is held near the top or bottom edge. */
	private tick = () => {
		this.frame = 0;
		const drag = this.drag;
		const view = this.host?.root.ownerDocument.defaultView;
		if (!drag?.managed || !view) return;
		if (scrollAtEdge(this.host?.scroller() ?? null, drag.y)) this.updateDrag();
		this.frame = view.requestAnimationFrame(this.tick);
	};

	private updateDrag() {
		const drag = this.drag;
		if (!drag) return;
		const hit = this.pointAt(drag.x, drag.y);
		if (!hit) return;
		if (hit.blockId === drag.startId) {
			if (drag.managed && drag.anchor) {
				// Back in the start block: the browser's selection again.
				drag.managed = false;
				this.store.clearSelection();
				setAnchorFocus(drag.startRich, drag.anchor.offset, hit.offset);
			}
			return;
		}
		if (!drag.anchor) {
			const position = getAnchorFocus(drag.startRich);
			drag.anchor = { blockId: drag.startId, offset: position?.anchor ?? 0 };
		}
		drag.managed = true;
		this.store.selectText(drag.anchor, hit);
		// Focus stays in the start block until the drag ends, its caret at the anchor.
		const now = getAnchorFocus(drag.startRich);
		if (now?.anchor !== drag.anchor.offset || now.focus !== drag.anchor.offset)
			setOffsets(drag.startRich, drag.anchor.offset);
	}

	private endDrag = () => {
		const drag = this.drag;
		this.drag = null;
		const view = this.host?.root.ownerDocument.defaultView;
		if (this.frame && view) view.cancelAnimationFrame(this.frame);
		this.frame = 0;
		// Focus moves to the range start now.
		if (drag?.managed) this.schedule();
	};
}
